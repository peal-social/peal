import { RuntimeContext } from "alchemy";
import { verifyJwsAccessToken } from "better-auth/oauth2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { managePartner, readPartner } from "peal-domain-access/Grants";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import type { PartnerScope } from "peal-domain-access/Partner/Scope";
import type { Tenant } from "peal-domain-access/Partner/Tenancy.query";
import type { Actor } from "peal-domain-shared/Actor";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import type { Credential } from "peal-domain-shared/Credential";
import { SecondStepRequired } from "peal-domain-shared/SecondStepRequired.rejection";
import { Unauthorized, workspaceHeader } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { isPartnerKey } from "../Access/PartnerSecrets.ts";
import { staffRole } from "../Legal/OfficerLive.ts";
import { Auth } from "./Auth.ts";
import { trustedOriginsOf } from "./AuthSettings.ts";
import { digestOf, isApiKey } from "./Keys.ts";
import {
  apiResourceOf,
  entersWorkspaces,
  grantedPermissions,
  issuerOf,
  mcpResourcesOf,
  workspaceClaim,
} from "./OAuth.ts";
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

/** A partner key that may act now: its account open in the key's opening, its maker still in the home workspace. */
export interface PartnerCaller {
  readonly keyId: string;
  readonly partnerId: WorkspaceId;
  readonly makerId: UserId;
  readonly scopes: ReadonlyArray<string>;
  /** What it holds in each workspace the partner owns: its own list, within what its maker now holds at home. */
  readonly permissions: ReadonlyArray<string>;
  readonly tenant: Extract<Tenant, { readonly _tag: "Open" }>;
}

/** Why a request is refused: no credential Peal accepts, no such workspace for it, or a missing second step. */
export type Refusal = Unauthorized | WorkspaceNotFound | SecondStepRequired;

/** Who the request is from, judged afresh each time. */
export class Authenticator extends Context.Service<
  Authenticator,
  {
    /**
     * The actor behind a request's headers. Every session cookie is read
     * fresh from storage, never from a cookie cache. `write` says the
     * request changes something: a cookie then needs a trusted `Origin`.
     * A cookie read that names an origin, or opens a WebSocket, needs a
     * trusted one too. `staff` says the request reaches a staff surface:
     * only then does a staff member naming no workspace act as `Staff`
     * (with their second step when the server requires it); everywhere
     * else they act as a `Person`, so they can list and create their own
     * workspaces. A workspace the request names that does not exist,
     * or that the caller is not in, is WorkspaceNotFound either way; a
     * member whose account lacks the second step the workspace (or, for
     * staff on a staff surface, the server) requires is SecondStepRequired.
     */
    readonly authenticate: (
      headers: Headers.Headers,
      options: { readonly write: boolean; readonly staff?: boolean | undefined },
    ) => Effect.Effect<Actor, Refusal>;
    /**
     * The partner key a request presents, for the partner's own routes:
     * its partner and account, its scopes, and what it holds in each
     * workspace the partner owns. Unauthorized for anything else.
     */
    readonly partnerKey: (headers: Headers.Headers) => Effect.Effect<PartnerCaller, Refusal>;
  }
>()("Peal/Authenticator") {}

const refused = Effect.fail(Unauthorized.make());
const notFound = Effect.fail(WorkspaceNotFound.make());
const secondStep = Effect.fail(SecondStepRequired.make());

/**
 * What the session reads of an account's row: what the admin plugin adds
 * (staff's role, a ban and until when) and whether two-step verification
 * is on.
 */
const Account = Schema.Struct({
  role: Schema.String.pipe(Schema.NullOr, Schema.optional),
  banned: Schema.Boolean.pipe(Schema.NullOr, Schema.optional),
  banExpires: Schema.Date.pipe(Schema.NullOr, Schema.optional),
  twoFactorEnabled: Schema.Boolean.pipe(Schema.NullOr, Schema.optional),
});
type Account = typeof Account.Type;
const decodeAccount = Schema.decodeUnknownEffect(Account);

/** Whether an account's roles, as Better Auth stores them (comma-separated, `admin,legal`), make it staff. */
export const holdsStaffRole = (roles: string | null | undefined) =>
  (roles ?? "").split(",").some((name) => name.trim() === staffRole);

/** The permission a partner key's maker must still hold in the home workspace for each partner scope. */
const partnerScopePermission = {
  "workspaces:read": readPartner,
  "workspaces:write": managePartner,
  "workspaces:delete": managePartner,
} as const satisfies Record<PartnerScope, string>;

const banned = (account: Account, now: Date) =>
  account.banned === true &&
  (account.banExpires === null || account.banExpires === undefined || account.banExpires > now);

/** The claims an OAuth access token carries that the session reads. */
const Claims = Schema.Struct({
  sub: Schema.String,
  azp: Schema.String,
  scope: Schema.optional(Schema.String),
  [workspaceClaim]: Schema.optional(Schema.String),
});
const decodeClaims = Schema.decodeUnknownOption(Claims);

/**
 * The {@link Authenticator} over Better Auth and the access model. On every
 * request it reads, never caches: the workspace's members and roles and its
 * two-step requirement (`Standing`), a key by its digest (`Bearer`), the
 * key's maker's role, and bans. The workspace is the `Peal-Workspace` header,
 * else the credential's own; never the path.
 */
export const AuthenticatorLive = Layer.effect(
  Authenticator,
  Effect.gen(function* () {
    const auth = yield* Auth;
    const access = yield* AccessInternalApi.Client;
    const origins = new Set(trustedOriginsOf(auth.settings));
    const issuer = issuerOf(auth.settings.publicUrl);
    // Better Auth's own keys, read in process; cached under this object for
    // five minutes, and read again for a token signed with a key it does not know.
    const jwksCacheKey = {};

    const inAuth = <A, E>(effect: Effect.Effect<A, E, RuntimeContext>) =>
      effect.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

    /** The account's row, read from the database on every request: its ban, its role and its second factor. */
    const accountOf = (userId: string) =>
      inAuth(
        Effect.gen(function* () {
          const instance = yield* auth.auth;
          const context = yield* Effect.promise(() => instance.$context);
          const user = yield* Effect.promise(() => context.internalAdapter.findUserById(userId));

          return user === null ? null : yield* decodeAccount(user).pipe(Effect.orDie);
        }),
      );

    /** An account that may act now: it exists and is not banned. */
    const standingAccount = Effect.fn(function* (userId: string) {
      const account = yield* accountOf(userId);
      if (account === null) return yield* refused;
      const now = yield* DateTime.now;
      if (banned(account, DateTime.toDateUtc(now))) return yield* refused;

      return account;
    });

    const standingOf = (workspaceId: WorkspaceId) =>
      access.Standing.get(workspaceId).pipe(Effect.orDie);

    /**
     * The role `userId` holds in the workspace named, or WorkspaceNotFound
     * whether it does not exist or they are not in it; SecondStepRequired
     * when it requires two-step verification their account lacks.
     */
    const memberOf = Effect.fn(function* (
      workspaceId: WorkspaceId,
      userId: string,
      secondFactor: boolean,
    ) {
      const standing = yield* standingOf(workspaceId);
      const role = standing?.members[userId];
      if (standing === null || role === undefined) return yield* notFound;
      if (standing.twoStepRequired && !secondFactor) return yield* secondStep;

      return role;
    });

    /** A workspace's API key, acting for its maker within what the maker now holds. */
    const byKey = Effect.fn("Peal.authenticate.key")(function* (
      token: string,
      named: string | undefined,
    ) {
      const digest = yield* digestOf(token);
      const bearer = yield* access.Bearer.get(digest).pipe(Effect.orDie);
      if (bearer === null || bearer._tag !== "Active") return yield* refused;
      const now = yield* DateTime.now;
      if (bearer.expiresAt !== null && !DateTime.isGreaterThan(bearer.expiresAt, now))
        return yield* refused;
      // A key acts in its own workspace only, and names no other.
      if (named !== undefined && named !== bearer.workspaceId) return yield* notFound;
      const role = (yield* standingOf(bearer.workspaceId))?.members[bearer.makerId];
      const maker = yield* accountOf(bearer.makerId);
      if (role === undefined || maker === null || banned(maker, DateTime.toDateUtc(now))) {
        // Its maker left the workspace or lost their account: the key goes
        // with them, from this request on.
        yield* access
          .RetireKey({ keyId: bearer.keyId }, { consistency: "strong" })
          .pipe(Effect.ignore);
        return yield* refused;
      }

      const held: ReadonlyArray<string> = roleTable[role];
      const actor: Actor = {
        _tag: "Member",
        userId: bearer.makerId,
        workspaceId: bearer.workspaceId,
        permissions: bearer.permissions.filter(
          (p) => held.includes(p) && !personOnlyPermissions.has(p),
        ),
        via: { _tag: "ApiKey", keyId: bearer.keyId },
      };
      return actor;
    });

    /**
     * A partner key: active, unexpired, made in the account's current
     * opening, and its maker still a member of the home workspace and not
     * banned; it holds its own permissions within what the maker's role
     * holds there now, never what only a person decides.
     */
    const byPartnerKey = Effect.fn("Peal.authenticate.partnerKey")(function* (token: string) {
      const digest = yield* digestOf(token);
      const bearer = yield* access.PartnerBearer.get(digest).pipe(Effect.orDie);
      if (bearer === null || bearer._tag !== "Active") return yield* refused;
      const now = yield* DateTime.now;
      if (bearer.expiresAt !== null && !DateTime.isGreaterThan(bearer.expiresAt, now))
        return yield* refused;
      const tenant = yield* access.Tenancy({ partnerId: bearer.partnerId }).pipe(Effect.orDie);
      if (tenant._tag !== "Open" || tenant.generation !== bearer.generation) return yield* refused;
      const role = (yield* standingOf(bearer.partnerId))?.members[bearer.makerId];
      const maker = yield* accountOf(bearer.makerId);
      if (role === undefined || maker === null || banned(maker, DateTime.toDateUtc(now)))
        return yield* refused;

      const held: ReadonlyArray<string> = roleTable[role];
      return {
        keyId: bearer.keyId,
        partnerId: bearer.partnerId,
        makerId: bearer.makerId,
        scopes: bearer.scopes.filter((scope) => held.includes(partnerScopePermission[scope])),
        permissions: bearer.permissions.filter(
          (p) => held.includes(p) && !personOnlyPermissions.has(p),
        ),
        tenant,
      } satisfies PartnerCaller;
    });

    /** A partner key in one of the workspaces its partner owns: never its home, never another's (not found). */
    const asPartnerKey = Effect.fn(function* (token: string, named: string | undefined) {
      const caller = yield* byPartnerKey(token);
      if (named === undefined || named === "" || !(named in caller.tenant.customers))
        return yield* notFound;

      const actor: Actor = {
        _tag: "Member",
        userId: caller.makerId,
        workspaceId: WorkspaceId.make(named),
        permissions: caller.permissions,
        via: { _tag: "PartnerKey", keyId: caller.keyId, partnerId: caller.partnerId },
      };
      return actor;
    });

    /**
     * An OAuth access token: a JWT Better Auth signed for the resource the
     * request reaches (the MCP endpoint, else the HTTP API), checked against
     * its own keys in process. It acts for its person, in the workspace it
     * is bound to (an MCP client's) or the one the request names (the
     * command line's), within what its scopes leave of their role.
     */
    const byAccessToken = Effect.fn("Peal.authenticate.oauth")(function* (
      token: string,
      named: string | undefined,
      surface: string | undefined,
    ) {
      const effectContext = yield* Effect.context<never>();

      const audience =
        surface === "mcp"
          ? [...mcpResourcesOf(auth.settings.publicUrl)]
          : apiResourceOf(auth.settings.publicUrl);
      const payload = yield* Effect.tryPromise({
        try: () =>
          verifyJwsAccessToken(token, {
            jwksCacheKey,
            jwksFetch: () =>
              auth.api.getJwks({}).pipe(Effect.orDie, inAuth, Effect.runPromiseWith(effectContext)),
            verifyOptions: { audience, issuer },
          }),
        // A token that does not verify, for any reason, is refused.
        catch: () => Unauthorized.make(),
      });
      const claims = decodeClaims(payload);
      if (claims._tag === "None") return yield* refused;
      const { sub, azp, scope } = claims.value;
      const scopes = (scope ?? "").split(" ").filter((s) => s !== "");
      if (!entersWorkspaces(scopes)) return yield* refused;
      const bound = claims.value[workspaceClaim];
      const account = yield* standingAccount(sub);
      const via: Credential = { _tag: "OAuth", clientId: azp };
      const userId = UserId.make(sub);
      if (bound !== undefined && named !== undefined && named !== bound) return yield* notFound;
      const asked = bound ?? named;
      if (asked === undefined || asked === "")
        return { _tag: "Person", userId, via } satisfies Actor;
      const workspaceId = WorkspaceId.make(asked);
      const role = yield* memberOf(workspaceId, userId, account.twoFactorEnabled === true);

      const permissions = grantedPermissions(
        {
          clientId: azp,
          scopes,
          workspaceId: bound === undefined ? undefined : WorkspaceId.make(bound),
        },
        workspaceId,
        roleTable[role],
        personOnlyPermissions,
      );
      return {
        _tag: "Member",
        userId,
        workspaceId,
        permissions: [...permissions],
        via,
      } satisfies Actor;
    });

    /**
     * A browser's session: a person, a member of the workspace named, or
     * staff. A change needs a trusted `Origin`. A read needs one too when
     * the request names an origin (a browser names one on every request
     * but a same-origin `GET`) or opens a WebSocket (a browser always
     * names its page's): so a page elsewhere, a live read included, reads
     * nothing with the cookie the browser sends along.
     */
    const byCookie = Effect.fn("Peal.authenticate.session")(function* (
      headers: Headers.Headers,
      write: boolean,
      staff: boolean,
    ) {
      const origin = headers["origin"];
      const opensSocket = headers["upgrade"]?.toLowerCase() === "websocket";
      const trusted = origin !== undefined && origins.has(origin);
      if (!trusted && (write || origin !== undefined || opensSocket)) return yield* refused;
      const session = yield* inAuth(
        auth.api.getSession({
          headers: new globalThis.Headers(Object.entries(headers)),
          query: { disableCookieCache: true },
        }),
      ).pipe(Effect.orDie);
      if (session === null) return yield* refused;
      const user = yield* standingAccount(session.user.id);
      const impersonatedBy = session.session.impersonatedBy;
      if (impersonatedBy) {
        const staff = yield* standingAccount(impersonatedBy);
        if (!holdsStaffRole(staff.role)) return yield* refused;
        if (auth.settings.staffTwoStep && staff.twoFactorEnabled !== true) return yield* secondStep;
      }
      const secondFactor = user.twoFactorEnabled === true;
      const via: Credential = {
        _tag: "Session",
        secondFactor,
        ...(impersonatedBy ? { impersonatedBy: UserId.make(impersonatedBy) } : {}),
      };
      const userId = UserId.make(session.user.id);
      const named = headers[workspaceHeader];
      if (named === undefined || named === "") {
        // Staff in their own session on a staff surface, when they name no
        // workspace; with PEAL_STAFF_TWO_STEP, only with their second step on.
        if (staff && holdsStaffRole(user.role) && !impersonatedBy) {
          if (auth.settings.staffTwoStep && !secondFactor) return yield* secondStep;
          return { _tag: "Staff", staffId: userId } satisfies Actor;
        }
        return { _tag: "Person", userId, via } satisfies Actor;
      }
      const workspaceId = WorkspaceId.make(named);
      const role = yield* memberOf(workspaceId, userId, secondFactor);

      const permissions = roleTable[role].filter(
        (p) => !impersonatedBy || !withheldWhileImpersonating.has(p),
      );
      return { _tag: "Member", userId, workspaceId, permissions, via } satisfies Actor;
    });

    return {
      authenticate: (headers, { write, staff = false }) =>
        Match.valueTags(presentedBy(headers), {
          Bearer: (presented) => {
            const named = headers[workspaceHeader];
            if (isApiKey(presented.token)) return byKey(presented.token, named);
            if (isPartnerKey(presented.token)) return asPartnerKey(presented.token, named);
            // Anything else may be an access token.
            if (presented.token === "" || presented.token.startsWith("peal_")) return refused;
            return byAccessToken(presented.token, named, headers[surfaceHeader]);
          },
          Cookie: () => byCookie(headers, write, staff),
          None: () => refused,
        }),
      partnerKey: (headers) => {
        const presented = presentedBy(headers);
        return presented._tag === "Bearer" && isPartnerKey(presented.token)
          ? byPartnerKey(presented.token)
          : refused;
      },
    };
  }),
);
