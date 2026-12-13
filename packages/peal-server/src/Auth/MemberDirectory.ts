import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type BetterAuthUserRow, personOf } from "../Notifications/People.ts";
import { atSurface } from "../Public/Domain.ts";
import { Auth } from "./Auth.ts";

/** Where the web app reads a workspace's members with their names and addresses. */
export const memberDirectoryPath = "/api/workspace/members";

const answer = <T>(status: number, body: T) => HttpServerResponse.jsonUnsafe(body, { status });

/**
 * One member as the directory shows them: their role from the access
 * model, and from their account their name, their address and whether
 * two-step verification is on. `name` and `email` are null for an account
 * that no longer exists.
 */
export interface Listed {
  readonly userId: string;
  readonly role: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly twoFactor: boolean;
}

/**
 * `GET /api/workspace/members`, with the `Peal-Workspace` header: the
 * workspace's members, each with their name and address. The access model
 * keeps user ids and roles only, never personal data; the names and
 * addresses are read here, from Better Auth's accounts, for this answer
 * only. Who may read is the access model's `Members` view's verdict, asked
 * with the caller's own credential: a member holding member:read (every
 * role). So 401 without a credential, 404 for a workspace the caller is not
 * in (whether or not it exists), 403 for a missing permission or second
 * step.
 */
export const MemberDirectoryRoutes = HttpRouter.add(
  "GET",
  memberDirectoryPath,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const named = request.headers[workspaceHeader];
    if (named === undefined || named === "") {
      return answer(400, {
        _tag: "BadRequest",
        message: "Name the workspace in the Peal-Workspace header.",
      });
    }
    const access = yield* AccessApi.Client;
    const auth = yield* Auth;
    const read = access.Members.get(WorkspaceId.make(named), {
      headers: atSurface("api", request.headers),
    });
    return yield* read.pipe(
      Effect.flatMap((roster) =>
        roster === null
          ? Effect.succeed(answer(404, { _tag: "WorkspaceNotFound" }))
          : Effect.gen(function* () {
              const instance = yield* auth.auth;
              const context = yield* Effect.promise(() => instance.$context);
              const members = Object.entries(roster.members).toSorted(([a], [b]) => {
                if (a < b) return -1;
                if (a > b) return 1;
                return 0;
              });
              const userIds = members.map(([userId]) => userId);
              const userRows =
                userIds.length === 0
                  ? []
                  : yield* Effect.promise(() =>
                      context.adapter.findMany<BetterAuthUserRow & { readonly id?: string }>({
                        model: "user",
                        where: [{ field: "id", operator: "in", value: userIds }],
                        limit: userIds.length,
                      }),
                    );

              const byId = new Map(userRows.map((row) => [String(row.id), row]));
              const items: ReadonlyArray<Listed> = members.map(([userId, role]) => {
                const row = byId.get(userId);
                const person = row === undefined ? Option.none() : personOf(row);
                return Option.match(person, {
                  onNone: () => ({ userId, role, name: null, email: null, twoFactor: false }),
                  onSome: (found) => ({
                    userId,
                    role,
                    name: found.name,
                    email: found.email,
                    twoFactor: found.twoFactor,
                  }),
                });
              });
              return answer(200, { items });
            }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped),
      ),
      Effect.catchTags({
        Unauthorized: (e) => Effect.succeed(answer(401, e)),
        WorkspaceNotFound: (e) => Effect.succeed(answer(404, e)),
        SecondStepRequired: (e) => Effect.succeed(answer(403, e)),
        MissingPermission: (e) => Effect.succeed(answer(403, e)),
      }),
      Effect.orDie,
    );
  }),
);
