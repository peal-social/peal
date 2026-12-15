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
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { AuthService, AuthServiceMemory, SessionLive } from "./auth/AuthService.ts";
import { makePaymentProviderMemory } from "./billing/StripePaymentProvider.ts";
import { ServerConfig, ServerConfigLive } from "./config/ServerConfig.ts";
import { PealServerRoutes } from "./http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "./mail/Mailer.ts";
import {
  makeAdExecutorMemory,
  makePublishDispatcherMemory,
  PealRuntimeMemory,
} from "./runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "./telemetry/PostHogService.ts";

const seedLocalDemo = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig;

    if (Option.isSome(config.databaseUrl)) {
      return;
    }

    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const workspaceId = WorkspaceId.make("ws_northstar");
    const ownerId = UserId.make("usr_dev_owner");
    const agentId = UserId.make("usr_dev_agent");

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

    yield* Effect.logInfo(
      `Peal V2 server listening on http://127.0.0.1:${String(config.port)} (demo workspace: ws_northstar, tokens: peal_dev_owner / peal_dev_agent)`,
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

  if (filePath.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }

  if (filePath.endsWith(".html")) {
    return "text/html; charset=utf-8";
  }

  return "application/octet-stream";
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

    const serveAsset = (pathname: string) =>
      Effect.gen(function* () {
        const cleanRelative = pathname.replace(/^\/+/u, "");
        const candidate = pathApi.resolve(distRoot, cleanRelative);

        if (candidate.startsWith(`${distRoot}${pathApi.sep}`)) {
          const exists = yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));

          if (exists) {
            const bytes = yield* fs.readFile(candidate).pipe(Effect.orElseSucceed(() => null));

            if (bytes !== null) {
              return HttpServerResponse.uint8Array(bytes, {
                contentType: contentTypeForPath(candidate),
              });
            }
          }
        }

        const html = yield* fs.readFileString(indexPath).pipe(Effect.orElseSucceed(() => ""));

        return HttpServerResponse.html(html);
      });

    yield* router.add("GET", "/", () => serveAsset("/index.html"));
    yield* router.add("GET", "/assets/*", (request) =>
      serveAsset(new URL(request.url, "http://peal.local").pathname),
    );
    yield* router.add("GET", "/calendar", () => serveAsset("/index.html"));
    yield* router.add("GET", "/compose", () => serveAsset("/index.html"));
    yield* router.add("GET", "/posts", () => serveAsset("/index.html"));
    yield* router.add("GET", "/media", () => serveAsset("/index.html"));
    yield* router.add("GET", "/ads", () => serveAsset("/index.html"));
    yield* router.add("GET", "/analytics", () => serveAsset("/index.html"));
    yield* router.add("GET", "/settings", () => serveAsset("/index.html"));
    yield* router.add("GET", "/review/:token", () => serveAsset("/index.html"));
    yield* router.add("GET", "/connect/:token", () => serveAsset("/index.html"));
  }),
).pipe(Layer.provide([BunFileSystem.layer, Path.layer]));

const buildServerLayer = () => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();

  const infra = Layer.mergeAll(
    ServerConfigLive,
    AuthServiceMemory,
    MailerMemory,
    PostHogServiceMemory,
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(infra));

  const runtime = Layer.mergeAll(
    infra,
    externals,
    PealRuntimeMemory.pipe(Layer.provide(externals)),
  );

  const httpServer = Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* ServerConfig;

      return BunHttpServer.layer({ hostname: config.host, port: config.port });
    }),
  ).pipe(Layer.provide(infra));

  const allRoutes = Layer.mergeAll(PealServerRoutes, StaticAppSpaRoutes);

  return Layer.mergeAll(
    HttpRouter.serve(allRoutes, { disableListenLog: false }).pipe(Layer.provide(httpServer)),
    seedLocalDemo,
  ).pipe(Layer.provide(runtime));
};

BunRuntime.runMain(Layer.launch(buildServerLayer()));
