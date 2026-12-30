import { BunFileSystem, BunHttpServer, BunRuntime } from "@effect/platform-bun";
import { CreatePost, CreateWorkspace, PealApi } from "@peal/domain";
import {
  ApiKeyId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import {
  AdAdapterRegistryLive,
  AdExecutorLive,
  SocialAdapterRegistryLive,
} from "./adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "./auth/AuthService.ts";
import { PealBetterAuthLive } from "./auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "./auth/TokenVault.ts";
import { StripePaymentProviderLive } from "./billing/StripePaymentProvider.ts";
import {
  isProductionServer,
  productionEmailConfigWarning,
  productionProxyConfigWarning,
  ServerConfig,
  ServerConfigLive,
  validateServerConfigSecrets,
} from "./config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "./db/OperationalStore.ts";
import { PlatformStoreLive, PlatformStoreMemory } from "./db/PlatformStore.ts";
import { PealFullServerRoutes } from "./http/PealHttpServer.ts";
import { StaticAppSpaRoutes } from "./http/StaticAppSpaRoutes.ts";
import { MailerLive, ReconnectAlertsLive } from "./mail/Mailer.ts";
import { losesLocalMedia, MEDIA_STORAGE_REQUIRED, MediaStorageLive } from "./media/MediaStorage.ts";
import { PublicHttpLive } from "./outbound/PublicHttp.ts";
import { PealRuntimeMemory, PealRuntimePostgres } from "./runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "./runtime/PostgresClusterRuntime.ts";
import { UnsentOptionsLive } from "./runtime/UnsentOptions.ts";
import { ObservabilityLive, RedactingConsoleLoggerLayer } from "./telemetry/Observability.ts";
import { PostHogServiceLive } from "./telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "./workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "./workers/PostDispatchWorker.ts";
import { PealWorkersLive } from "./workers/WorkerSupervisor.ts";

/**
 * Seconds without a byte either way before a connection is closed, 255 at most. It frees what is
 * left of an answer nobody reads. A quiet live read sends a comment more often than this.
 */
const CONNECTION_IDLE_SECONDS = 240;

const POSTGRES_MAX_CONNECTIONS = 24;

/**
 * Keeps a warm baseline of PostgreSQL sessions open across 60s idle windows so the first
 * concurrent request burst after quiet periods does not pay connection startup latency.
 */
const POSTGRES_MIN_CONNECTIONS = 8;

const seedLocalDemo = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const isProduction = isProductionServer(config);
    const warnings = [
      productionEmailConfigWarning(config),
      productionProxyConfigWarning(config),
      losesLocalMedia(config) ? Option.some(MEDIA_STORAGE_REQUIRED) : Option.none(),
    ];
    yield* Effect.forEach(Array.getSomes(warnings), (warning) => Effect.logWarning(warning), {
      concurrency: 1,
      discard: true,
    });

    if (Option.isSome(config.databaseUrl) || isProduction || !config.enableLocalDevSeed) {
      yield* Effect.logInfo(
        `Peal server listening on http://${config.host}:${String(config.port)} (${
          Option.isSome(config.databaseUrl)
            ? "PostgreSQL 18 + Effect Cluster + Better Auth Enterprise"
            : "in-memory runtime — set PEAL_ENABLE_DEV_SEED=true for local dev seed tokens"
        })`,
      );
      return;
    }

    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const store = yield* OperationalStore;
    const workspaceId = WorkspaceId.make("ws_northstar");
    const ownerId = UserId.make("usr_dev_owner");
    const agentId = UserId.make("usr_dev_agent");

    yield* store
      .upsertMembership({
        email: "maya@northstar.example",
        mfaEnabled: true,
        name: "Maya Chen",
        role: "owner",
        userId: ownerId,
        workspaceId,
      })
      .pipe(Effect.ignore);

    yield* auth.registerSession({
      secondFactor: true,
      token: "peal_dev_person",
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: "peal_dev_owner",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_dev_agent"),
      revoked: false,
      role: "editor",
      scopes: ["workspace:read", "workspace:write", "ads:read", "ads:propose"],
      secret: "peal_dev_agent",
      userId: agentId,
      workspaceId,
    });

    const personHeaders = Headers.fromInput({ authorization: "Bearer peal_dev_person" });
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer peal_dev_owner" });

    yield* peal
      .CreateWorkspace(
        new CreateWorkspace({
          name: "Northstar Robotics",
          ownerId,
          slug: "northstar-robotics",
          timeZone: TimeZone.make("America/New_York"),
          workspaceId,
        }),
        { headers: personHeaders },
      )
      .pipe(Effect.ignore);

    yield* peal
      .CreatePost(
        new CreatePost({
          idempotencyKey: "seed_post_1",
          parts: [
            {
              mediaIds: [],
              text: "Shipping Peal locally across 8 networks + Meta & Google Ads Change Sheets.",
            },
          ],
          postId: PostId.make("post_seed_1"),
          targets: [
            {
              platform: "linkedin",
              socialAccountId: SocialAccountId.make("soc_li_northstar"),
              targetId: PostTargetId.make("tgt_seed_1"),
            },
          ],
          workspaceId,
        }),
        { headers: ownerHeaders },
      )
      .pipe(Effect.ignore);

    const nowMs = yield* Clock.currentTimeMillis;

    yield* store
      .recordAuditEvent({
        action: "workspace.bootstrapped",
        actorId: ownerId,
        actorKind: "human",
        actorLabel: "Maya Chen",
        category: "workspace",
        createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
        id: "aud_seed_1",
        ipAddress: "127.0.0.1",
        metadataJson: '{"mode":"in-memory-dev"}',
        targetId: workspaceId,
        workspaceId,
      })
      .pipe(Effect.ignore);

    yield* Effect.logInfo(
      `Peal server listening on http://${config.host}:${String(config.port)} (in-memory dev workspace: ws_northstar, tokens: peal_dev_owner / peal_dev_agent)`,
    );
  }),
);

const buildServerLayer = () =>
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      yield* validateServerConfigSecrets(config);
      const baseInfra = Layer.mergeAll(ServerConfigLive, PublicHttpLive());
      const observability = ObservabilityLive.pipe(Layer.provide(baseInfra));
      const sharedSqlLayer = Option.isSome(config.databaseUrl)
        ? makePostgresSqlLayer(
            config.databaseUrl.value,
            POSTGRES_MAX_CONNECTIONS,
            POSTGRES_MIN_CONNECTIONS,
          )
        : null;

      const persistenceLayer =
        sharedSqlLayer !== null
          ? Layer.mergeAll(OperationalStorePostgres, PlatformStoreLive).pipe(
              Layer.provideMerge(sharedSqlLayer),
            )
          : Layer.mergeAll(OperationalStoreMemory, PlatformStoreMemory);

      const coreServices = Layer.mergeAll(
        baseInfra,
        MediaStorageLive.pipe(Layer.provide(baseInfra)),
        MailerLive.pipe(Layer.provide(baseInfra)),
        PostHogServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, persistenceLayer))),
        SocialAdapterRegistryLive.pipe(Layer.provide(baseInfra)),
        AdAdapterRegistryLive.pipe(Layer.provide(baseInfra)),
        persistenceLayer,
      );

      const authAndVault = Layer.mergeAll(
        PealBetterAuthLive.pipe(Layer.provide(coreServices)),
        TokenVaultLive.pipe(Layer.provide(coreServices)),
      );

      const fullInfra = Layer.mergeAll(
        coreServices,
        authAndVault,
        AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(coreServices, authAndVault))),
        AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
      );

      const externals = Layer.mergeAll(
        SessionLive,
        ErasureCascadeLive,
        ReconnectAlertsLive,
        StripePaymentProviderLive,
        PublishDispatcherLive,
        AdExecutorLive,
        UnsentOptionsLive,
      ).pipe(Layer.provide(fullInfra));

      const domainRuntime =
        sharedSqlLayer !== null
          ? PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(externals, sharedSqlLayer)))
          : PealRuntimeMemory.pipe(Layer.provide(externals));

      const runtime = Layer.mergeAll(fullInfra, externals, domainRuntime).pipe(
        Layer.provideMerge(observability),
      );
      const httpServer = BunHttpServer.layer({
        hostname: config.host,
        idleTimeout: CONNECTION_IDLE_SECONDS,
        port: config.port,
      });
      const allRoutes = Layer.mergeAll(
        PealFullServerRoutes,
        StaticAppSpaRoutes.pipe(Layer.provide([BunFileSystem.layer, Path.layer])),
      );

      return Layer.mergeAll(
        HttpRouter.serve(allRoutes, { disableListenLog: false }).pipe(Layer.provide(httpServer)),
        PealWorkersLive,
        seedLocalDemo,
      ).pipe(Layer.provide(runtime));
    }),
  ).pipe(Layer.provide(ServerConfigLive));

BunRuntime.runMain(
  Layer.launch(buildServerLayer()).pipe(Effect.provide(RedactingConsoleLoggerLayer)),
);
