import { RuntimeContext } from "alchemy";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import type { Actor } from "peal-domain-shared/Actor";
import type { Credential } from "peal-domain-shared/Credential";
import { Unauthorized, workspaceHeader } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Auth, trustedOriginsConfig } from "./Auth.ts";
import { digestOf, isApiKey } from "./Keys.ts";
import { personOnlyPermissions, roleTable, withheldWhileImpersonating } from "./Roles.ts";

/** What a request presents: a bearer credential, a session cookie, or nothing. */
export type Presented =
  | { readonly _tag: "Bearer"; readonly token: string }
  | { readonly _tag: "Cookie" }
  | { readonly _tag: "None" };

/**
 * What a request presents. A bearer credential (`Authorization`, or a DPoP
 * proof) is looked at first and alone: when one is presented, the cookie
 * beside it is never read, so a key that stopped working never falls back
 * to the browser's session.
 */
export const presentedBy = (headers: Headers.Headers): Presented => {
  const authorization = headers["authorization"];
  if (authorization !== undefined || headers["dpop"] !== undefined) {
    const [scheme, token, ...rest] = (authorization ?? "").trim().split(/\s+/u);
    return scheme?.toLowerCase() === "bearer" && token !== undefined && rest.length === 0
      ? { _tag: "Bearer", token }
      : { _tag: "Bearer", token: "" };
  }
  return headers["cookie"] === undefined ? { _tag: "None" } : { _tag: "Cookie" };
};

/** Who the request is from, judged afresh each time. */
export class Authenticator extends Context.Service<
  Authenticator,
  {
    /**
     * The actor behind a request's headers, or Unauthorized. `write` says the
     * request changes something: a cookie then needs a trusted `Origin`, and
     * its session is read from the database, never its five-minute cache.
     */
    readonly authenticate: (headers: Headers.Headers, options: { readonly write: boolean }) => Effect.Effect<Actor, Unauthorized>;
  }
>()("Peal/Authenticator") {}

const refused = Effect.fail(new Unauthorized());

/**
 * What the session reads of an account's row: what the admin plugin adds
 * (staff's role, a ban and until when) and whether two-step verification
 * is on.
 */
const Account = Schema.Struct({
  role: Schema.optional(Schema.NullOr(Schema.String)),
  banned: Schema.optional(Schema.NullOr(Schema.Boolean)),
  banExpires: Schema.optional(Schema.NullOr(Schema.Date)),
  twoFactorEnabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
});
type Account = typeof Account.Type;
const decodeAccount = Schema.decodeUnknownSync(Account);

const banned = (account: Account, now: Date) =>
  account.banned === true &&
  (account.banExpires === null || account.banExpires === undefined || account.banExpires > now);

/**
 * The {@link Authenticator} over Better Auth and the access model. On every
 * request it reads, never caches: the workspace's members and roles and its
 * two-step requirement (`Standing`), a key by its digest (`Bearer`), the
 * key's maker's role, and bans. The workspace is the `Peal-Workspace` header,
 * else the key's; never the path.
 */
export const AuthenticatorLive = Layer.effect(
  Authenticator,
  Effect.gen(function* () {
    const auth = yield* Auth;
    const access = yield* AccessInternalApi.Client;
    const origins = new Set(yield* trustedOriginsConfig);

    /**
     * The account's row, read from the database on every request: its ban,
     * its role and its second factor, never a session's cached copy.
     */
    const accountOf = (userId: string) =>
      Effect.gen(function* () {
        const instance = yield* auth.auth;
        const context = yield* Effect.promise(() => instance.$context);
        const user = yield* Effect.promise(() => context.internalAdapter.findUserById(userId));
        return user === null ? null : decodeAccount(user);
      }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

    const standingOf = (workspaceId: WorkspaceId) => access.Standing.get(workspaceId).pipe(Effect.orDie);

    /** A workspace's API key, acting for its maker within what the maker now holds. */
    const byKey = Effect.fn("Peal.authenticate.key")(function* (token: string, named: string | undefined) {
      if (!isApiKey(token)) return yield* refused;
      const bearer = yield* access.Bearer.get(yield* digestOf(token)).pipe(Effect.orDie);
      if (bearer === null || bearer._tag !== "Active") return yield* refused;
      const now = yield* DateTime.now;
      if (bearer.expiresAt !== null && !DateTime.isGreaterThan(bearer.expiresAt, now)) return yield* refused;
      // A key acts in its own workspace only.
      if (named !== undefined && named !== bearer.workspaceId) return yield* refused;
      const role = (yield* standingOf(bearer.workspaceId))?.members[bearer.makerId];
      if (role === undefined) return yield* refused;
      const maker = yield* accountOf(bearer.makerId);
      if (maker === null || banned(maker, DateTime.toDateUtc(now))) return yield* refused;
      const held: ReadonlyArray<string> = roleTable[role];
      const actor: Actor = {
        _tag: "Member",
        userId: bearer.makerId,
        workspaceId: bearer.workspaceId,
        permissions: bearer.permissions.filter((p) => held.includes(p) && !personOnlyPermissions.has(p)),
        via: { _tag: "ApiKey", keyId: bearer.keyId },
      };
      return actor;
    });

    /** A browser's session: a person, a member of the workspace named, or staff. */
    const byCookie = Effect.fn("Peal.authenticate.session")(function* (headers: Headers.Headers, write: boolean) {
      if (write) {
        const origin = headers["origin"];
        if (origin === undefined || !origins.has(origin)) return yield* refused;
      }
      const session = yield* auth.api
        .getSession({
          headers: new globalThis.Headers(Object.entries(headers)),
          query: { disableCookieCache: write },
        })
        .pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped, Effect.orDie);
      if (session === null) return yield* refused;
      const user = yield* accountOf(session.user.id);
      if (user === null || banned(user, DateTime.toDateUtc(yield* DateTime.now))) return yield* refused;
      const impersonatedBy = session.session.impersonatedBy;
      const via: Credential = {
        _tag: "Session",
        secondFactor: user.twoFactorEnabled === true,
        ...(impersonatedBy ? { impersonatedBy: UserId.make(impersonatedBy) } : {}),
      };
      const userId = UserId.make(session.user.id);
      const named = headers[workspaceHeader];
      if (named === undefined || named === "") {
        // Staff in their own session, when they name no workspace.
        if (user.role === "admin" && !impersonatedBy) return { _tag: "Staff", staffId: userId } satisfies Actor;
        return { _tag: "Person", userId, via } satisfies Actor;
      }
      const workspaceId = WorkspaceId.make(named);
      const standing = yield* standingOf(workspaceId);
      const role = standing?.members[userId];
      // Not a member, or lacking the second factor the workspace requires:
      // signed in, and holding nothing there.
      if (role === undefined || standing === null || (standing.twoStepRequired && !via.secondFactor)) {
        return { _tag: "Person", userId, via } satisfies Actor;
      }
      const permissions = roleTable[role].filter((p) => !impersonatedBy || !withheldWhileImpersonating.has(p));
      return { _tag: "Member", userId, workspaceId, permissions, via } satisfies Actor;
    });

    return {
      authenticate: (headers, { write }) => {
        const presented = presentedBy(headers);
        switch (presented._tag) {
          case "Bearer":
            return byKey(presented.token, headers[workspaceHeader]);
          case "Cookie":
            return byCookie(headers, write);
          case "None":
            return refused;
        }
      },
    };
  }),
);
