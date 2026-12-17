import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "./adapters/Registry.ts";
import type { SocialAdapterRegistry } from "./adapters/social/SocialAdapter.ts";
import { AuthServiceLive, SessionLive } from "./auth/AuthService.ts";
import { PealBetterAuthLive } from "./auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "./auth/TokenVault.ts";
import { makePaymentProviderMemory } from "./billing/StripePaymentProvider.ts";
import type { ServerConfig, ServerConfigValues } from "./config/ServerConfig.ts";
import { ServerConfigTest } from "./config/ServerConfig.ts";
import { OperationalStorePostgres } from "./db/OperationalStore.ts";
import { PgliteSqlLayer } from "./db/PgliteSql.ts";
import { PealFullServerRoutes } from "./http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "./mail/Mailer.ts";
import type { MediaStorage } from "./media/MediaStorage.ts";
import { MediaStorageMemory } from "./media/MediaStorage.ts";
import type { PublicHttp } from "./outbound/PublicHttp.ts";
import { PublicHttpFake } from "./outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "./runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "./telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "./workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "./workers/PostDispatchWorker.ts";

export { PgliteSqlLayer } from "./db/PgliteSql.ts";

/**
 * In-process PostgreSQL `OperationalStore` backed by `@electric-sql/pglite` (WASM Postgres).
 * Gives unit, E2E, and Tear concurrency tests real Postgres SQL parity (`FOR UPDATE SKIP LOCKED`,
 * `pg_advisory_xact_lock`, `ON CONFLICT`) without requiring an external Docker Postgres container.
 */
export const OperationalStorePglite = OperationalStorePostgres.pipe(
  Layer.provide(PgliteSqlLayer),
  Layer.orDie,
);

export interface TestServerStackOptions {
  readonly config?: Partial<ServerConfigValues>;
  readonly fakeHttp?: Layer.Layer<PublicHttp | HttpClient.HttpClient>;
  readonly manual?: boolean;
  readonly mediaStorage?: Layer.Layer<MediaStorage, never, ServerConfig>;
  readonly socialRegistry?: Layer.Layer<
    SocialAdapterRegistry,
    never,
    PublicHttp | HttpClient.HttpClient
  >;
}

/**
 * Builds the full PGlite-backed Peal application layer (Domain + OperationalStore + Better Auth +
 * TokenVault + Adapters + Workers) for server and E2E tests.
 */
export const makeTestAppLayer = (options?: TestServerStackOptions) => {
  const cfg = ServerConfigTest(options?.config);
  const fakeHttp = options?.fakeHttp ?? PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const runtime = makePealRuntimeInMemory(options?.manual === true ? { manual: true } : undefined);
  const payments = makePaymentProviderMemory();
  const adExec = makeAdExecutorMemory();

  const mediaStorageLayer =
    options?.mediaStorage !== undefined
      ? options.mediaStorage.pipe(Layer.provide(cfg))
      : MediaStorageMemory;
  const socialRegistryLayer = (options?.socialRegistry ?? SocialAdapterRegistryLive).pipe(
    Layer.provide(fakeHttp),
  );

  const baseInfra = Layer.mergeAll(
    cfg,
    fakeHttp,
    OperationalStorePglite,
    MailerMemory,
    PostHogServiceMemory,
    mediaStorageLayer,
    socialRegistryLayer,
    AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, cfg))),
  );
  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
    TokenVaultLive.pipe(Layer.provide(baseInfra)),
  );
  const fullInfra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
    AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    payments.layer,
    PublishDispatcherLive,
    adExec.layer,
  ).pipe(Layer.provide(fullInfra));
  const appLayer = Layer.mergeAll(
    fullInfra,
    externals,
    runtime.layer.pipe(Layer.provide(Layer.mergeAll(fullInfra, externals))),
  );

  return { adExec, appLayer, cfg, payments, runtime };
};

/**
 * Scoped HTTP + domain test harness wiring `makeTestAppLayer` into `PealFullServerRoutes`
 * with automatic web-handler disposal on scope release.
 */
export const makeTestHttpStack = (options?: TestServerStackOptions) =>
  Effect.gen(function* () {
    const stack = makeTestAppLayer(options);
    const sharedCtx = yield* Layer.build(stack.appLayer);
    const sharedLayer = Layer.succeedContext(sharedCtx);
    const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
    const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const apiOrigin = (options?.config?.apiUrl ?? "https://api.peal.example").replace(/\/+$/u, "");
    const req = (path: string, init?: RequestInit) =>
      Effect.promise(() => handler(new Request(`${apiOrigin}${path}`, init)));

    return {
      ...stack,
      handler,
      req,
      sharedLayer,
    };
  });
