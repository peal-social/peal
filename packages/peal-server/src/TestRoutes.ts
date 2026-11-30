import { Platform } from "peal-domain-social-accounts/Platform";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { connectReached } from "./SocialAccounts/Connect.ts";
import { FakeMode, FakePlatform } from "./SocialAccounts/FakePlatform.ts";
import { MemoryFiles } from "./Media/MemoryBucket.ts";
import { atSurface } from "./Public/Domain.ts";

const SignIn = Schema.Struct({
  workspaceId: WorkspaceId,
  platform: Platform,
  platformAccountId: Schema.NonEmptyString,
  handle: Schema.NonEmptyString,
});

const notFound = HttpServerResponse.empty({ status: 404 });

/** `PEAL_TEST_ROUTES=on`: the routes below answer; otherwise every one is 404. */
const testRoutesOn = Config.String("PEAL_TEST_ROUTES").pipe(Config.withDefault("off"));

/**
 * What a test, or the drive script against a local entry, does in place of
 * the outside world, off unless `PEAL_TEST_ROUTES=on`:
 *
 * - `POST /test/connect`: a platform's sign-in answered for the member
 *   whose headers it carries (the fake platform's, with a made-up token),
 *   and the social account is connected as the sign-in routes will;
 * - `POST /test/platform` sets how the fake platform answers next, and
 *   `GET /test/platform` says what it was sent;
 * - `PUT /test/bucket/<key>`: the in-memory bucket takes a file, as a
 *   browser sends one to a signed upload URL.
 */
export const TestRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const on = (yield* testRoutesOn) === "on";
    const guarded = <E, R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
      on ? handler : Effect.succeed(notFound);
    return Layer.mergeAll(
      HttpRouter.add(
        "POST",
        "/test/connect",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const body = yield* Schema.decodeUnknownEffect(SignIn)(yield* request.json);
            const socialAccountId = yield* connectReached(
              yield* SocialAccountsInternalApi.Client,
              atSurface("api", request.headers),
              { workspaceId: body.workspaceId, platform: body.platform, login: null, accountId: null },
              {
                platformAccountId: body.platformAccountId,
                handle: body.handle,
                displayName: null,
                avatarUrl: null,
                secret: { accessToken: `synthetic-fake-token-${body.platformAccountId}`, refreshToken: null },
                lifetime: { _tag: "Lasting" },
                scopes: [],
              },
            );
            return yield* HttpServerResponse.json({ socialAccountId });
          }).pipe(
            Effect.catchTag(["SchemaError", "HttpServerError"], () => Effect.succeed(HttpServerResponse.empty({ status: 400 }))),
            Effect.catch((error) => HttpServerResponse.json(error, { status: 422 }).pipe(Effect.orDie)),
          ),
        ),
      ),
      HttpRouter.add(
        "POST",
        "/test/platform",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const mode = yield* Schema.decodeUnknownEffect(FakeMode)(yield* request.json);
            yield* (yield* FakePlatform).set(mode);
            return HttpServerResponse.empty({ status: 204 });
          }).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 400 })))),
        ),
      ),
      HttpRouter.add(
        "GET",
        "/test/platform",
        guarded(
          Effect.gen(function* () {
            const fake = yield* FakePlatform;
            return yield* HttpServerResponse.json({
              calls: yield* fake.calls,
              byKind: yield* fake.callsByKind,
              posts: yield* fake.posts,
              intervals: yield* fake.intervals,
            });
          }).pipe(Effect.orDie),
        ),
      ),
      HttpRouter.add(
        "PUT",
        "/test/bucket/*",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const key = decodeURIComponent(new URL(request.url, "http://localhost").pathname.replace(/^\/test\/bucket\//u, ""));
            const files = yield* MemoryFiles;
            if ((yield* files.get(key)) !== undefined && request.headers["if-none-match"] === "*") {
              return HttpServerResponse.empty({ status: 412 });
            }
            const bytes = new Uint8Array(yield* request.arrayBuffer);
            yield* files.put(key, { bytes, contentType: request.headers["content-type"] ?? "" });
            return HttpServerResponse.empty({ status: 200 });
          }).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 400 })))),
        ),
      ),
    );
  }),
).pipe(Layer.orDie);
