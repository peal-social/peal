import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Predicate from "effect/Predicate";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { UserId } from "peal-domain-shared/User.id";
import { Auth } from "./Auth.ts";
import { Authenticator } from "./Authenticator.ts";

// The people who have an account, as the server's staff read them when
// someone asks for help. Accounts are Better Auth's, not a model's, so
// these are routes of the server's own, beside each model's staff Api,
// and read only: no action on an account is offered here.

const answer = <T>(status: number, body: T) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

const inAuth = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** How many accounts a page of the search holds. */
export const usersPageSize = 30;

/** The longest search. */
const maxQueryLength = 200;

/**
 * Staff in their own session, as the session judges every staff call (the
 * role table's rules: staff naming no workspace, never acting as someone,
 * with their second step where the server asks for it); a refusal answered
 * as the Domain protocol answers one.
 */
const staffOnly = <E, R>(read: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const authenticator = yield* Authenticator;
    const actor = yield* authenticator
      .authenticate(request.headers, { write: false, staff: true })
      .pipe(Effect.option);
    if (actor._tag === "None") return answer(401, { _tag: "Unauthorized" });
    if (actor.value._tag !== "Staff") return answer(403, { _tag: "StaffOnly" });
    return yield* read;
  });

interface StaffUserRow {
  readonly id?: string | null | undefined;
  readonly name?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly emailVerified?: boolean | null | undefined;
  readonly role?: string | null | undefined;
  readonly banned?: boolean | null | undefined;
  readonly twoFactorEnabled?: boolean | null | undefined;
  readonly banReason?: string | null | undefined;
  readonly createdAt?: Date | string | null | undefined;
  readonly banExpires?: Date | string | null | undefined;
}

const isoOf = (value: Date | string | null | undefined): string | null => {
  if (value instanceof Date) return value.toISOString();
  return Predicate.isString(value) ? value : null;
};

/** One account as the search lists it. */
const summaryOf = (row: StaffUserRow) => ({
  userId: String(row.id),
  name: Predicate.isString(row.name) ? row.name : null,
  email: Predicate.isString(row.email) ? row.email : null,
  emailVerified: row.emailVerified === true,
  role: Predicate.isString(row.role) ? row.role : null,
  banned: row.banned === true,
  createdAt: isoOf(row.createdAt),
});

/**
 * `GET /staff/users?query=&offset=`: accounts whose address or name holds
 * `query` (every account without one), newest first, a page at a time,
 * with how many there are.
 */
const users = staffOnly(
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const url = new URL(request.url, "http://peal.invalid");
    const query = (url.searchParams.get("query") ?? "").trim().slice(0, maxQueryLength);
    const offset = Math.max(0, Number.parseInt(url.searchParams.get("offset") ?? "0", 10) || 0);
    const auth = yield* Auth;
    const instance = yield* inAuth(auth.auth);
    const { adapter } = yield* Effect.promise(() => instance.$context);
    const rows =
      query === ""
        ? yield* Effect.promise(() =>
            adapter.findMany<StaffUserRow>({
              model: "user",
              where: [],
              sortBy: { field: "createdAt", direction: "desc" },
              limit: offset + usersPageSize + 1,
            }),
          )
        : yield* Effect.forEach(
            ["email", "name"] as const,
            (field) =>
              Effect.promise(() =>
                adapter.findMany<StaffUserRow>({
                  model: "user",
                  where: [
                    {
                      field,
                      operator: "contains" as const,
                      value: field === "email" ? query.toLowerCase() : query,
                    },
                  ],
                  sortBy: { field: "createdAt", direction: "desc" },
                  limit: offset + usersPageSize + 1,
                }),
              ),
            { concurrency: 2 },
          ).pipe(Effect.map(([byEmail, byName]) => [...(byEmail ?? []), ...(byName ?? [])]));

    const seen = new Set<string>();
    const found = (rows ?? [])
      .filter((row) => (seen.has(String(row["id"])) ? false : (seen.add(String(row["id"])), true)))
      .toSorted((a, b) =>
        String(isoOf(b["createdAt"])).localeCompare(String(isoOf(a["createdAt"]))),
      );
    const page = found.slice(offset, offset + usersPageSize);
    return answer(200, {
      items: page.map(summaryOf),
      nextOffset: found.length > offset + usersPageSize ? offset + usersPageSize : null,
    });
  }),
);

/**
 * `GET /staff/users/{userId}`: one account: who they are, how they sign in
 * (each method, never a secret), whether two-step verification is on,
 * whether they are banned and until when, how many sessions they have open,
 * and the workspaces they are in with their role.
 */
const user = staffOnly(
  Effect.gen(function* () {
    const params = yield* HttpRouter.params;
    const userId = params["userId"] ?? "";
    const auth = yield* Auth;
    const instance = yield* inAuth(auth.auth);
    const context = yield* Effect.promise(() => instance.$context);
    const row = yield* Effect.promise(() =>
      context.adapter.findOne<StaffUserRow>({
        model: "user",
        where: [{ field: "id", value: userId }],
      }),
    ).pipe(Effect.orElseSucceed(() => null));
    if (row === null) return answer(404, { _tag: "UserNotFound" });
    const [accounts, sessions] = yield* Effect.promise(() =>
      Promise.all([
        context.internalAdapter.findAccounts(userId),
        context.internalAdapter.listSessions(userId),
      ]),
    );
    const nowUtc = yield* DateTime.now;
    const now = DateTime.toEpochMillis(nowUtc);
    const access = yield* AccessInternalApi.Client;
    const { workspaces } = yield* access
      .WorkspacesOf({ userId: UserId.make(userId) })
      .pipe(Effect.orDie);

    return answer(200, {
      ...summaryOf(row),
      twoStepEnabled: row["twoFactorEnabled"] === true,
      banReason: Predicate.isString(row["banReason"]) ? row["banReason"] : null,
      banExpiresAt: isoOf(row["banExpires"]),
      signInMethods: accounts.map((account) =>
        account.providerId === "credential" ? "password" : account.providerId,
      ),
      openSessions: sessions.filter(
        (session) => DateTime.toEpochMillis(DateTime.makeUnsafe(session.expiresAt)) > now,
      ).length,
      workspaces: workspaces.map(({ workspaceId, name, slug, role }) => ({
        workspaceId,
        name,
        slug,
        role,
      })),
    });
  }),
);

/** The staff's reads of accounts. */
export const StaffUserRoutes = HttpRouter.addAll([
  HttpRouter.route("GET", "/staff/users", users),
  HttpRouter.route("GET", "/staff/users/:userId", user),
]);
