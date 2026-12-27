import { CreateWorkspace, PealApi } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import type { UnsentTargetOptions } from "@peal/shared/TargetOptions";
import { unsentOptionsWith } from "@peal/shared/TargetOptions";
import { TimeZone } from "@peal/shared/TimeZone";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AuthServiceShape } from "../src/auth/AuthService.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfigValues } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import type { MailerShape } from "../src/mail/Mailer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpLive } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
  PealRuntimePostgres,
} from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { UnsentOptions } from "../src/runtime/UnsentOptions.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { SessionWithoutMediaCheck } from "./media-harness.ts";

export const reviewWorkspaceId = WorkspaceId.make("ws_review_1");
const reviewOwnerId = UserId.make("usr_review_owner");

const API = "https://api.peal.example";

/**
 * Boots the full HTTP server with one workspace, its owner and a write-only agent key: in memory, or
 * on the PostgreSQL store and domain runtime production uses.
 */
export const makeReviewServer = (options?: {
  readonly config?: Partial<ServerConfigValues>;
  readonly postgresUrl?: string;
  /** Plans posts as jobs in the store, as production does. */
  readonly storedJobs?: boolean;
  /** Lets posts name files that aren't uploaded, as posts saved before that check do. */
  readonly uncheckedMedia?: boolean;
  /** The options no adapter sends, when a test needs a list of its own. */
  readonly unsentOptions?: UnsentTargetOptions;
  readonly workspaceId?: WorkspaceId;
}) =>
  Effect.gen(function* () {
    const workspaceId = options?.workspaceId ?? reviewWorkspaceId;
    const sqlLayer =
      options?.postgresUrl !== undefined
        ? makePostgresSqlLayer(Redacted.make(options.postgresUrl), 6)
        : undefined;
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory();
    const domainRuntime =
      sqlLayer !== undefined
        ? PealRuntimePostgres.pipe(Layer.provide(sqlLayer))
        : makePealRuntimeInMemory().layer;
    const coreInfra = Layer.mergeAll(
      sqlLayer !== undefined
        ? OperationalStorePostgres.pipe(Layer.provide(sqlLayer))
        : OperationalStoreMemory,
      MailerMemory,
      MediaStorageMemory,
      PostHogServiceMemory,
      PublicHttpLive(),
      ServerConfigTest({
        apiUrl: API,
        appUrl: "https://app.peal.example",
        strictDomainSync: true,
        ...options?.config,
      }),
    );
    const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(coreInfra), Layer.orDie);
    const infra = Layer.mergeAll(
      coreInfra,
      TokenVaultLive.pipe(Layer.provide(coreInfra)),
      betterAuthLayer,
      AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(coreInfra, betterAuthLayer))),
    );
    const externals = Layer.mergeAll(
      options?.uncheckedMedia === true ? SessionWithoutMediaCheck : SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      payments.layer,
      options?.storedJobs === true ? PublishDispatcherLive : dispatcher.layer,
      executor.layer,
    ).pipe(Layer.provide(infra));
    const unsentOptions = Layer.succeed(
      UnsentOptions,
      options?.unsentOptions ?? unsentOptionsWith({ threadsLocationTagging: false }),
    );
    const runtimeLayer = Layer.mergeAll(
      infra,
      externals,
      unsentOptions,
      domainRuntime.pipe(Layer.provide(Layer.mergeAll(externals, unsentOptions))),
    );

    let auth: AuthServiceShape | undefined;
    let mailer: MailerShape | undefined;
    let peal: Context.Service.Shape<typeof PealApi.Client> | undefined;
    let store: OperationalStoreShape | undefined;
    const capture = Layer.effectDiscard(
      Effect.gen(function* () {
        auth = yield* AuthService;
        mailer = yield* Mailer;
        peal = yield* PealApi.Client;
        store = yield* OperationalStore;
      }),
    ).pipe(Layer.provide(runtimeLayer));

    const { dispose, handler } = HttpRouter.toWebHandler(
      Layer.mergeAll(PealFullServerRoutes, capture).pipe(Layer.provide(runtimeLayer)),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const request = (
      path: string,
      init?: { readonly body?: Schema.Json; readonly headers?: Record<string, string> },
      token?: string,
    ) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`${API}${path}`, {
            ...(init?.body !== undefined
              ? { body: JSON.stringify(init.body), method: "POST" }
              : { method: "GET" }),
            headers: {
              "content-type": "application/json",
              ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
              ...init?.headers,
            },
          }),
        );
        return { headers: response.headers, status: response.status, text: await response.text() };
      });

    const v1 = (
      command: string,
      { input, token }: { readonly input: Schema.Json; readonly token: string },
    ) => request(`/v1/${command}`, { body: { input } }, token);

    yield* request("/healthz");
    if (auth === undefined || mailer === undefined || peal === undefined || store === undefined) {
      return yield* Effect.die("Review server did not start");
    }

    yield* auth.registerSession({
      secondFactor: true,
      token: "person_token",
      userId: reviewOwnerId,
    });
    yield* auth.registerSession({
      email: "owner@review.example",
      role: "owner",
      secondFactor: true,
      token: "owner_token",
      userId: reviewOwnerId,
      workspaceId,
    });
    yield* auth.registerMcpToken({
      clientId: "agent",
      revoked: false,
      role: "editor",
      scopes: ["workspace:read", "workspace:write"],
      token: "agent_token",
      userId: reviewOwnerId,
      workspaceId,
    });
    // From inside the server: HTTP callers can't pick a workspace id. A restart finds it created.
    yield* peal
      .CreateWorkspace(
        new CreateWorkspace({
          name: "Review Co",
          ownerId: reviewOwnerId,
          slug: "review-co",
          timeZone: TimeZone.make("UTC"),
          workspaceId,
        }),
        { headers: { authorization: "Bearer person_token" } },
      )
      .pipe(Effect.catchTag("WorkspaceAlreadyExists", () => Effect.void));

    const createPost = (
      postId: string,
      { mediaIds = [], text }: { readonly mediaIds?: readonly string[]; readonly text: string },
    ) =>
      v1("CreatePost", {
        input: {
          idempotencyKey: `idem_${postId}`,
          parts: [{ mediaIds: [...mediaIds], text }],
          postId,
          targets: [
            { platform: "linkedin", socialAccountId: "sa_li_1", targetId: `tgt_${postId}_li` },
          ],
          workspaceId,
        },
        token: "owner_token",
      });
    const updatePost = (postId: string, text: string) =>
      v1("UpdatePost", {
        input: {
          parts: [{ mediaIds: [], text }],
          postId,
          targets: [
            { platform: "linkedin", socialAccountId: "sa_li_1", targetId: `tgt_${postId}_li` },
          ],
          workspaceId,
        },
        token: "agent_token",
      });
    const createBatch = (
      postIds: readonly string[],
      extra: { readonly recipientEmail?: string; readonly title?: string } = {},
      token = "owner_token",
    ) =>
      request(
        `/api/workspaces/${workspaceId}/review-batches`,
        { body: { postIds: [...postIds], title: "December posts", ...extra } },
        token,
      );

    return { auth, createBatch, createPost, mailer, peal, request, store, updatePost, v1 };
  });

export const decodeJson = <S extends Schema.Decoder<unknown, never>>(schema: S, text: string) =>
  Schema.decodeEffect(Schema.fromJsonString(schema))(text).pipe(Effect.orDie);

export const BatchCreated = Schema.Struct({ reviewBatchId: Schema.String, token: Schema.String });

export const PublicBatch = Schema.Struct({
  posts: Schema.Array(
    Schema.Struct({
      contentDigest: Schema.optional(Schema.String),
      postId: Schema.String,
    }),
  ),
});
