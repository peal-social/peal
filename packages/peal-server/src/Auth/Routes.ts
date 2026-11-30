import { RuntimeContext } from "alchemy";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { atSurface } from "../Public/Domain.ts";
import { Auth, authBasePath } from "./Auth.ts";
import { issueKey } from "./IssueKey.ts";

/**
 * Better Auth's routes under `/api/auth`: sign-up, sign-in, sign-out,
 * sessions, two-step verification and the staff's admin routes, answered as
 * Better Auth answers them (status, redirects, `Set-Cookie`).
 */
export const AuthRoutes = HttpRouter.add(
  "*",
  `${authBasePath}/*`,
  Effect.gen(function* () {
    const auth = yield* Auth;
    return yield* auth.fetch;
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped),
);

const KeyBody = Schema.Struct({
  name: Schema.NonEmptyString,
  permissions: Schema.Array(Schema.String),
  expiresAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
});

const answer = (status: number, body: unknown) => HttpServerResponse.jsonUnsafe(body, { status });

/**
 * `POST /api/keys`: issue an API key in the workspace `Peal-Workspace`
 * names, for the caller (a session, or a key holding apiKey:create). The
 * answer carries the key's secret, `key`, this once: only its digest is
 * kept. The model judges the caller (`CreateKey`), so the answer is its
 * verdict: 401 without a credential, 403 for a permission, 400 for an
 * expiry, as the rejection says.
 */
export const KeyRoutes = HttpRouter.add(
  "POST",
  "/api/keys",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const body = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(KeyBody)), Effect.option);
    const named = request.headers[workspaceHeader];
    if (Option.isNone(body) || named === undefined) {
      return answer(400, { _tag: "BadRequest", message: "Send { name, permissions, expiresAt? } and the Peal-Workspace header." });
    }
    return yield* issueKey(
      {
        workspaceId: WorkspaceId.make(named),
        name: body.value.name,
        permissions: body.value.permissions,
        expiresAt: body.value.expiresAt ?? null,
      },
      atSurface("api", request.headers),
    ).pipe(
      Effect.map((issued) => answer(201, issued)),
      Effect.catchTags({
        Unauthorized: (e) => Effect.succeed(answer(401, e)),
        MissingPermission: (e) => Effect.succeed(answer(403, e)),
        PermissionNotGrantable: (e) => Effect.succeed(answer(403, e)),
        InvalidExpiry: (e) => Effect.succeed(answer(400, e)),
      }),
      Effect.orDie,
    );
  }),
);
