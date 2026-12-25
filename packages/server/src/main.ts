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
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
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
  productionEmailConfigWarning,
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
import { MailerLive, ReconnectAlertsLive } from "./mail/Mailer.ts";
import { MediaStorageLive } from "./media/MediaStorage.ts";
import { PublicHttpLive } from "./outbound/PublicHttp.ts";
import { PealRuntimeMemory, PealRuntimePostgres } from "./runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "./runtime/PostgresClusterRuntime.ts";
import { UnsentOptionsLive } from "./runtime/UnsentOptions.ts";
import { ObservabilityLive } from "./telemetry/Observability.ts";
import { PostHogServiceLive } from "./telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "./workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "./workers/PostDispatchWorker.ts";
import { PealWorkersLive } from "./workers/WorkerSupervisor.ts";

/**
 * Seconds without a byte either way before a connection is closed, 255 at most. It frees what is
 * left of an answer nobody reads. A quiet live read sends a comment more often than this.
 */
const CONNECTION_IDLE_SECONDS = 240;

const seedLocalDemo = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const isProduction = config.nodeEnv.toLowerCase() === "production";
    const emailWarning = productionEmailConfigWarning(config);

    if (Option.isSome(emailWarning)) {
      yield* Effect.logWarning(emailWarning.value);
    }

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
              text: "Shipping Peal V2 locally across 8 networks + Meta & Google Ads Change Sheets.",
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
      `Peal V2 server listening on http://${config.host}:${String(config.port)} (in-memory dev workspace: ws_northstar, tokens: peal_dev_owner / peal_dev_agent)`,
    );
  }),
);

const contentTypeForPath = (filePath: string): string => {
  if (filePath.endsWith(".js") || filePath.endsWith(".mjs")) {
    return "application/javascript; charset=utf-8";
  }

  if (filePath.endsWith(".css")) {
    return "text/css; charset=utf-8";
  }

  if (filePath.endsWith(".svg")) {
    return "image/svg+xml";
  }

  if (filePath.endsWith(".png")) {
    return "image/png";
  }

  if (filePath.endsWith(".webp")) {
    return "image/webp";
  }

  if (filePath.endsWith(".ico")) {
    return "image/x-icon";
  }

  if (filePath.endsWith(".woff2")) {
    return "font/woff2";
  }

  if (filePath.endsWith(".json") || filePath.endsWith(".webmanifest")) {
    return "application/json; charset=utf-8";
  }

  if (filePath.endsWith(".txt")) {
    return "text/plain; charset=utf-8";
  }

  if (filePath.endsWith(".html")) {
    return "text/html; charset=utf-8";
  }

  return "application/octet-stream";
};

const safeDecodePathname = (rawPathname: string): string => {
  try {
    return decodeURIComponent(rawPathname);
  } catch {
    return rawPathname;
  }
};

const StaticAppSpaRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const pathApi = yield* Path.Path;

    if (Option.isNone(config.appDistDir)) {
      return;
    }

    const distRoot = pathApi.resolve(config.appDistDir.value);
    const indexPath = pathApi.join(distRoot, "index.html");
    const hasIndex = yield* fs.exists(indexPath).pipe(Effect.orElseSucceed(() => false));

    if (!hasIndex) {
      return;
    }

    const indexHtml = yield* fs.readFileString(indexPath).pipe(Effect.orElseSucceed(() => ""));
    const indexResponse = HttpServerResponse.html(indexHtml).pipe(
      HttpServerResponse.setHeader("cache-control", "no-cache"),
      HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
      HttpServerResponse.setHeader("x-frame-options", "DENY"),
      HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
    );

    const staticAssetCache = new Map<string, HttpServerResponse.HttpServerResponse | null>();
    const MAX_STATIC_ASSET_CACHE = 256;

    const serveAsset = (pathname: string) =>
      Effect.gen(function* () {
        const cleanRelative = safeDecodePathname(pathname).replace(/^\/+/u, "");

        if (cleanRelative === "" || cleanRelative === "index.html") {
          return indexResponse;
        }

        const cached = staticAssetCache.get(cleanRelative);
        if (cached !== undefined) {
          return cached ?? indexResponse;
        }

        const candidate = pathApi.resolve(distRoot, cleanRelative);

        if (candidate.startsWith(`${distRoot}${pathApi.sep}`)) {
          const exists = yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));

          if (exists) {
            const bytes = yield* fs.readFile(candidate).pipe(Effect.orElseSucceed(() => null));

            if (bytes !== null) {
              const isImmutableAsset = cleanRelative.startsWith("assets/");
              const cacheControl = isImmutableAsset
                ? "public, max-age=31536000, immutable"
                : "public, max-age=3600";

              const contentType = contentTypeForPath(candidate);
              let response = HttpServerResponse.uint8Array(bytes, {
                contentType,
              }).pipe(
                HttpServerResponse.setHeader("cache-control", cacheControl),
                HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
                HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
              );

              if (contentType.startsWith("text/html")) {
                response = HttpServerResponse.setHeader(response, "x-frame-options", "DENY");
              }

              if (staticAssetCache.size < MAX_STATIC_ASSET_CACHE) {
                staticAssetCache.set(cleanRelative, response);
              }

              return response;
            }
          }
        }

        if (staticAssetCache.size < MAX_STATIC_ASSET_CACHE) {
          staticAssetCache.set(cleanRelative, null);
        }

        return indexResponse;
      });

    yield* router.add("GET", "/", () => serveAsset("/index.html"));
    yield* router.add("GET", "/favicon.svg", () => serveAsset("/favicon.svg"));
    yield* router.add("GET", "/favicon.ico", () => serveAsset("/favicon.ico"));
    yield* router.add("GET", "/robots.txt", () => serveAsset("/robots.txt"));
    yield* router.add("GET", "/assets/*", (request) =>
      serveAsset(new URL(request.url, "http://peal.local").pathname),
    );
    yield* router.add("GET", "/login", () => serveAsset("/index.html"));
    yield* router.add("GET", "/signup", () => serveAsset("/index.html"));
    yield* router.add("GET", "/demo", () => serveAsset("/index.html"));
    yield* router.add("GET", "/demo/*", () => serveAsset("/index.html"));
    yield* router.add("GET", "/invite/:slug", () => serveAsset("/index.html"), {
      redactedParams: ["slug"],
    });
    yield* router.add("GET", "/oauth/consent", () => serveAsset("/index.html"));
    yield* router.add("GET", "/onboarding/welcome", () => serveAsset("/index.html"));
    yield* router.add("GET", "/account/settings", () => serveAsset("/index.html"));
    yield* router.add("GET", "/account/settings/*", () => serveAsset("/index.html"));
    yield* router.add("GET", "/review/:token", () => serveAsset("/index.html"), {
      redactedParams: ["token"],
    });
    yield* router.add("GET", "/connect/:token", () => serveAsset("/index.html"), {
      redactedParams: ["token"],
    });
    yield* router.add("GET", "/:workspace/publish", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/publish/*", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/media", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/analytics", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/ads", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/settings", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/settings/*", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace", () => serveAsset("/index.html"));
  }),
).pipe(Layer.provide([BunFileSystem.layer, Path.layer]));

const buildServerLayer = () =>
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      yield* validateServerConfigSecrets(config);
      const baseInfra = Layer.mergeAll(ServerConfigLive, PublicHttpLive());
      const observability = ObservabilityLive.pipe(Layer.provide(baseInfra));
      const sharedSqlLayer = Option.isSome(config.databaseUrl)
        ? makePostgresSqlLayer(config.databaseUrl.value)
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
        PostHogServiceLive.pipe(Layer.provide(baseInfra)),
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
      const allRoutes = Layer.mergeAll(PealFullServerRoutes, StaticAppSpaRoutes);

      return Layer.mergeAll(
        HttpRouter.serve(allRoutes, { disableListenLog: false }).pipe(Layer.provide(httpServer)),
        PealWorkersLive,
        seedLocalDemo,
      ).pipe(Layer.provide(runtime));
    }),
  ).pipe(Layer.provide(ServerConfigLive));

BunRuntime.runMain(Layer.launch(buildServerLayer()));
