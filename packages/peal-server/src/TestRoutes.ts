import { RuntimeContext } from "alchemy";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Platform } from "peal-domain-social-accounts/Platform";
import { Auth } from "./Auth/Auth.ts";
import { dateAt } from "./Dates.ts";
import { MemoryFiles } from "./Media/MemoryBucket.ts";
import { requiredScopesOf } from "./Platforms/RequiredScopes.ts";
import { atSurface } from "./Public/Domain.ts";
import { connectReached } from "./SocialAccounts/Connect.ts";
import { FakeMode, FakePlatform } from "./SocialAccounts/FakePlatform.ts";

const NewWorkspace = Schema.Struct({
  workspaceId: WorkspaceId,
  name: Schema.NonEmptyString,
  slug: Slug,
});

const postJson = <A, I, Out, E, R>(
  on: boolean,
  route: `/${string}`,
  schema: Schema.Codec<A, I>,
  handle: (body: A, request: HttpServerRequest) => Effect.Effect<Out, E, R>,
) =>
  HttpRouter.add(
    "POST",
    route,
    on
      ? Effect.gen(function* () {
          const request = yield* HttpServerRequest;
          const rawJson = yield* request.json;
          const body = yield* Schema.decodeUnknownEffect(schema)(rawJson);
          const payload = yield* handle(body, request);
          return yield* HttpServerResponse.json(payload);
        }).pipe(
          Effect.catchTag(["SchemaError", "HttpServerError"], () =>
            Effect.succeed(HttpServerResponse.empty({ status: 400 })),
          ),
          Effect.catch((error) =>
            HttpServerResponse.json(error, { status: 422 }).pipe(Effect.orDie),
          ),
        )
      : Effect.succeed(notFound),
  );

const SignIn = Schema.Struct({
  workspaceId: WorkspaceId,
  platform: Platform,
  platformAccountId: Schema.NonEmptyString,
  handle: Schema.NonEmptyString,
  scopes: Schema.Array(Schema.String).pipe(Schema.optionalKey),
});

const Roles = Schema.Struct({ email: Schema.NonEmptyString, role: Schema.NonEmptyString });

const Aged = Schema.Struct({ email: Schema.NonEmptyString, hours: Schema.Int });

/** A session as the secondary storage keeps it, beside its account. */
const Kept = Schema.fromJsonString(
  Schema.Struct({ session: Schema.Record(Schema.String, Schema.Unknown), user: Schema.Unknown }),
);

const encodeKept = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Json));

const notFound = HttpServerResponse.empty({ status: 404 });

/** The key a request to the in-memory bucket names: its path after `/test/bucket/`. */
const bucketKeyOf = (url: string) =>
  decodeURIComponent(new URL(url, "http://localhost").pathname.replace(/^\/test\/bucket\//u, ""));

/**
 * A browser sends a file to the in-memory bucket, and reads it back, from
 * the web app's origin, as it does a real bucket under its upload CORS
 * rule: any origin, the signed request's headers.
 */
const bucketCors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, PUT",
  "access-control-allow-headers": "content-type, if-none-match",
};

/** Better Auth's context, its adapters and its secondary storage, as the server's own routes reach it. */
const authContext = Effect.gen(function* () {
  const auth = yield* Auth;
  const instance = yield* auth.auth.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);
  return yield* Effect.promise(() => instance.$context);
});

/** The account an address names, as Better Auth stores it (lower case). */
const userIdOf = (email: string) =>
  Effect.gen(function* () {
    const context = yield* authContext;
    const found = yield* Effect.promise(() =>
      context.internalAdapter.findUserByEmail(email.toLowerCase()),
    );

    return found === null ? yield* Effect.fail("unknown" as const) : found.user.id;
  });

/** `PEAL_TEST_ROUTES=on`: the routes below answer; otherwise every one is 404. */
const testRoutesOn = Config.String("PEAL_TEST_ROUTES").pipe(Config.withDefault("off"));

/** Wraps a test-route handler so it returns 404 unless `PEAL_TEST_ROUTES=on`. */
export const guardTestRoutes = Effect.map(testRoutesOn, (value) => {
  const on = value === "on";
  return {
    on,
    guarded: <E, R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
      on ? handler : Effect.succeed(notFound),
  };
});

/**
 * What a test, or the drive script against a local entry, does in place of
 * the outside world, off unless `PEAL_TEST_ROUTES=on`:
 *
 * - `POST /test/workspace`: creates a workspace for the member whose
 *   headers it carries, as the setup page does through the access model;
 * - `POST /test/connect`: a platform's sign-in answered for the member
 *   whose headers it carries (the fake platform's, with a made-up token),
 *   and the social account is connected as the sign-in routes will;
 * - `POST /test/platform` sets how the fake platform answers next, and
 *   `GET /test/platform` says what it was sent;
 * - `PUT /test/bucket/<key>`: the in-memory bucket takes a file, as a
 *   browser sends one to a signed upload URL, and `GET` answers it, as a
 *   signed download does (with CORS, as a browser calls both);
 * - `POST /test/staff` gives an account Better Auth's roles
 *   (comma-separated, `admin` for staff, `admin,legal` for the legal
 *   desk), as a self-hoster does in the database: no page grants them;
 * - `POST /test/sessions/age` moves the sign-in time of an account's
 *   sessions back by `hours`, so they read as signed in that long ago.
 */
export const TestRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const { on, guarded } = yield* guardTestRoutes;

    return Layer.mergeAll(
      postJson(on, "/test/workspace", NewWorkspace, (body, request) =>
        Effect.gen(function* () {
          const access = yield* AccessApi.Client;
          yield* access.CreateWorkspace(body, {
            consistency: "strong",
            headers: atSurface("api", request.headers),
          });

          return { workspaceId: body.workspaceId };
        }),
      ),
      postJson(on, "/test/connect", SignIn, (body, request) =>
        Effect.gen(function* () {
          const socialAccounts = yield* SocialAccountsInternalApi.Client;
          const socialAccountId = yield* connectReached(
            socialAccounts,
            atSurface("api", request.headers),
            {
              workspaceId: body.workspaceId,
              platform: body.platform,
              login: null,
              accountId: null,
            },
            {
              platformAccountId: body.platformAccountId,
              handle: body.handle,
              displayName: null,
              avatarUrl: null,
              secret: {
                accessToken: `synthetic-fake-token-${body.platformAccountId}`,
                refreshToken: null,
              },
              lifetime: { _tag: "Lasting" },
              scopes:
                body.scopes === undefined
                  ? [...requiredScopesOf(body.platform, null)]
                  : [...body.scopes],
            },
          );

          return { socialAccountId };
        }),
      ),
      HttpRouter.add(
        "POST",
        "/test/platform",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const rawJson = yield* request.json;
            const mode = yield* Schema.decodeUnknownEffect(FakeMode)(rawJson);
            yield* (yield* FakePlatform).set(mode);

            return HttpServerResponse.empty({ status: 204 });
          }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 }))),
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
        "POST",
        "/test/staff",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const rawJson = yield* request.json;
            const body = yield* Schema.decodeUnknownEffect(Roles)(rawJson);
            const userId = yield* userIdOf(body.email);
            const context = yield* authContext;
            yield* Effect.promise(() =>
              context.internalAdapter.updateUser(userId, { role: body.role }),
            );

            return HttpServerResponse.empty({ status: 204 });
          }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 }))),
        ),
      ),
      HttpRouter.add(
        "POST",
        "/test/sessions/age",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const rawJson = yield* request.json;
            const body = yield* Schema.decodeUnknownEffect(Aged)(rawJson);
            const userId = yield* userIdOf(body.email);
            const context = yield* authContext;
            const back = body.hours * 3_600_000;
            const sessions = yield* Effect.promise(() =>
              context.internalAdapter.listSessions(userId),
            );
            const nowMs = yield* Clock.currentTimeMillis;
            yield* Effect.forEach(
              sessions,
              (session) =>
                Effect.gen(function* () {
                  const createdAt = dateAt(dateAt(session.createdAt).getTime() - back);
                  yield* Effect.promise(() =>
                    context.adapter.update({
                      model: "session",
                      where: [{ field: "token", value: session.token }],
                      update: { createdAt },
                    }),
                  );
                  const storage = context.secondaryStorage;
                  const kept =
                    storage === undefined
                      ? null
                      : yield* Effect.promise(async () => storage.get(session.token));
                  const parsed = Option.getOrNull(Schema.decodeUnknownOption(Kept)(kept));
                  if (storage !== undefined && parsed !== null) {
                    const ttl = Math.max(
                      1,
                      Math.floor((dateAt(session.expiresAt).getTime() - nowMs) / 1000),
                    );
                    // The date as JSON writes one: its ISO text.
                    const text = yield* encodeKept({
                      ...parsed,
                      session: { ...parsed.session, createdAt: createdAt.toISOString() },
                    });
                    yield* Effect.promise(async () => storage.set(session.token, text, ttl));
                  }
                }),
              { concurrency: 1 },
            );

            return HttpServerResponse.empty({ status: 204 });
          }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 }))),
        ),
      ),
      HttpRouter.add(
        "PUT",
        "/test/bucket/*",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const key = bucketKeyOf(request.url);
            const files = yield* MemoryFiles;
            if ((yield* files.get(key)) !== undefined && request.headers["if-none-match"] === "*") {
              return HttpServerResponse.empty({ status: 412 });
            }
            const buffer = yield* request.arrayBuffer;
            const bytes = new Uint8Array(buffer);
            yield* files.put(key, { bytes, contentType: request.headers["content-type"] ?? "" });

            return HttpServerResponse.empty({ status: 200, headers: bucketCors });
          }).pipe(
            Effect.orElseSucceed(() =>
              HttpServerResponse.empty({ status: 400, headers: bucketCors }),
            ),
          ),
        ),
      ),
      HttpRouter.add(
        "GET",
        "/test/bucket/*",
        guarded(
          Effect.gen(function* () {
            const file = yield* (yield* MemoryFiles).get(
              bucketKeyOf((yield* HttpServerRequest).url),
            );

            return file === undefined
              ? HttpServerResponse.empty({ status: 404, headers: bucketCors })
              : HttpServerResponse.uint8Array(file.bytes, {
                  contentType: file.contentType,
                  headers: bucketCors,
                });
          }),
        ),
      ),
      HttpRouter.add(
        "OPTIONS",
        "/test/bucket/*",
        HttpServerResponse.empty({ status: 204, headers: bucketCors }).pipe(
          Effect.succeed,
          guarded,
        ),
      ),
    );
  }),
).pipe(Layer.orDie);
