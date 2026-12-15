import { BunHttpServer, BunRuntime } from "@effect/platform-bun";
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
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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

      return BunHttpServer.layer({ hostname: "127.0.0.1", port: config.port });
    }),
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    HttpRouter.serve(PealServerRoutes, { disableListenLog: false }).pipe(Layer.provide(httpServer)),
    seedLocalDemo,
  ).pipe(Layer.provide(runtime));
};

BunRuntime.runMain(Layer.launch(buildServerLayer()));
