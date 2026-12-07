import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { UserId } from "peal-domain-shared/User.id";
import { authContext, authenticateStaff, isoOf, noStoreJson, userRow } from "./Me.ts";

// The people who have an account, as the server's staff read them when
// someone asks for help. Accounts are Better Auth's, not a model's, so
// these are routes of the server's own, beside each model's staff Api,
// and read only: no action on an account is offered here.

/** How many accounts a page of the search holds. */
const usersPageSize = 30;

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
    const authResult = yield* authenticateStaff(false);
    if (authResult._tag === "Denied") return authResult.response;
    return yield* read;
  });

/** One account as the search lists it. */
const summaryOf = (row: Record<string, unknown>) => ({
  userId: String(row["id"]),
  name: typeof row["name"] === "string" ? row["name"] : null,
  email: typeof row["email"] === "string" ? row["email"] : null,
  emailVerified: row["emailVerified"] === true,
  role: typeof row["role"] === "string" ? row["role"] : null,
  banned: row["banned"] === true,
  createdAt: isoOf(row["createdAt"]),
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
    const { adapter } = yield* authContext;
    const rows =
      query === ""
        ? yield* Effect.promise(() =>
            adapter.findMany<Record<string, unknown>>({
              model: "user",
              where: [],
              sortBy: { field: "createdAt", direction: "desc" },
              limit: offset + usersPageSize + 1,
            }),
          )
        : yield* Effect.promise(() =>
            Promise.all(
              (["email", "name"] as const).map((field) =>
                adapter.findMany<Record<string, unknown>>({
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
            ),
          ).pipe(Effect.map(([byEmail, byName]) => [...(byEmail ?? []), ...(byName ?? [])]));
    const seen = new Set<string>();
    const found = (rows ?? [])
      .filter((row) => (seen.has(String(row["id"])) ? false : (seen.add(String(row["id"])), true)))
      .toSorted((a, b) =>
        String(isoOf(b["createdAt"])).localeCompare(String(isoOf(a["createdAt"]))),
      );
    const page = found.slice(offset, offset + usersPageSize);
    return noStoreJson(200, {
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
    const context = yield* authContext;
    const row = yield* userRow(userId);
    if (row === null) return noStoreJson(404, { _tag: "UserNotFound" });
    const [accounts, sessions] = yield* Effect.promise(() =>
      Promise.all([
        context.internalAdapter.findAccounts(userId),
        context.internalAdapter.listSessions(userId),
      ]),
    );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const access = yield* AccessInternalApi.Client;
    const { workspaces } = yield* access
      .WorkspacesOf({ userId: UserId.make(userId) })
      .pipe(Effect.orDie);
    return noStoreJson(200, {
      ...summaryOf(row),
      twoStepEnabled: row["twoFactorEnabled"] === true,
      banReason: typeof row["banReason"] === "string" ? row["banReason"] : null,
      banExpiresAt: isoOf(row["banExpires"]),
      signInMethods: accounts.map((account) =>
        account.providerId === "credential" ? "password" : account.providerId,
      ),
      openSessions: sessions.filter((session) => new Date(session.expiresAt).getTime() > now)
        .length,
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
