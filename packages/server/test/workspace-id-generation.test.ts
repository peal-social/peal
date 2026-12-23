import { describe, expect, it } from "@effect/vitest";
import { PealApi, RenameWorkspace } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpLive } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const ownerId = UserId.make("usr_ws_id_owner");
const GENERATED_WORKSPACE_ID = /^ws_[0-9a-f]{32}$/u;

const BootstrapResponse = Schema.Struct({ workspaceId: Schema.String });
const CommandResponse = Schema.Struct({
  reply: Schema.Struct({ workspaceId: Schema.String }),
  stream: Schema.String,
});

type IsActive = (workspaceId: string) => Effect.Effect<boolean>;

const makeRoutes = (onReady: (isActive: IsActive) => void) => {
  const core = Layer.mergeAll(
    AuthServiceMemory,
    OperationalStoreMemory,
    MailerMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    PublicHttpLive(),
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
    }),
  );
  const infra = Layer.mergeAll(
    core,
    TokenVaultLive.pipe(Layer.provide(core)),
    PealBetterAuthLive.pipe(Layer.provide(core), Layer.orDie),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));
  const runtime = Layer.mergeAll(
    infra,
    externals,
    makePealRuntimeInMemory().layer.pipe(Layer.provide(externals)),
  );
  const session = Layer.effectDiscard(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      const headers = yield* auth.internalSystemHeaders("workspace-id-test");
      yield* auth.registerSession({ secondFactor: true, token: "person", userId: ownerId });
      onReady((workspaceId) =>
        peal
          .RenameWorkspace(
            new RenameWorkspace({
              name: "Workspace",
              timeZone: TimeZone.make("UTC"),
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers },
          )
          .pipe(
            Effect.as(true),
            Effect.catchTag("WorkspaceNotActive", () => Effect.succeed(false)),
            Effect.orDie,
          ),
      );
    }),
  );

  return Layer.mergeAll(PealFullServerRoutes, session).pipe(Layer.provide(runtime));
};

const withServer = <A, E>(
  use: (
    post: (path: string, body: string) => Effect.Effect<{ status: number; text: string }>,
    isActive: IsActive,
  ) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      let isActive: IsActive = () => Effect.die("The server has not started");
      const routes = makeRoutes((ready) => {
        isActive = ready;
      });
      const { dispose, handler } = HttpRouter.toWebHandler(routes, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      return yield* use(
        (path, body) =>
          Effect.promise(async () => {
            const response = await handler(
              new Request(`https://api.peal.example${path}`, {
                body,
                headers: { authorization: "Bearer person", "content-type": "application/json" },
                method: "POST",
              }),
            );

            return { status: response.status, text: await response.text() };
          }),
        (workspaceId) => isActive(workspaceId),
      );
    }),
  );

const createInput = (slug: string, workspaceId?: string) => ({
  name: "Workspace",
  ownerId,
  slug,
  timeZone: "UTC",
  ...(workspaceId !== undefined ? { workspaceId } : {}),
});

/** Ids another tenant already uses for something else, and the prefix of the instance directory. */
const CHOSEN_IDS = ["post_of_another_workspace", "node", "ws_chosen_by_the_caller"] as const;

describe("workspace ids are generated by the server", () => {
  it.effect("ignores a workspaceId sent to POST /api/workspaces/bootstrap", () =>
    withServer((post, isActive) =>
      Effect.gen(function* () {
        for (const [index, chosen] of CHOSEN_IDS.entries()) {
          const response = yield* post(
            "/api/workspaces/bootstrap",
            JSON.stringify({
              name: "Workspace",
              slug: `boot-${String(index)}`,
              workspaceId: chosen,
            }),
          );
          expect(response.status).toBe(201);
          const body = Schema.decodeSync(Schema.fromJsonString(BootstrapResponse))(response.text);
          expect(body.workspaceId).toMatch(GENERATED_WORKSPACE_ID);
          const active = yield* Effect.all([isActive(body.workspaceId), isActive(chosen)], {
            concurrency: 1,
          });
          expect(active).toEqual([true, false]);
        }
      }),
    ),
  );

  it.effect("ignores a workspaceId sent to POST /v1/CreateWorkspace and does not need one", () =>
    withServer((post, isActive) =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (const [index, chosen] of [...CHOSEN_IDS, undefined].entries()) {
          const response = yield* post(
            "/v1/CreateWorkspace",
            JSON.stringify({ input: createInput(`v1-${String(index)}`, chosen) }),
          );
          expect(response.status).toBe(200);
          const body = Schema.decodeSync(Schema.fromJsonString(CommandResponse))(response.text);
          expect(body.reply.workspaceId).toMatch(GENERATED_WORKSPACE_ID);
          expect(body.stream).toBe(`Workspace/${body.reply.workspaceId}`);
          const active = yield* isActive(body.reply.workspaceId);
          expect(active).toBe(true);
          seen.add(body.reply.workspaceId);
        }
        expect(seen.size).toBe(CHOSEN_IDS.length + 1);
      }),
    ),
  );

  it.effect("ignores a workspaceId sent to CreateWorkspace over /rpc", () =>
    withServer((post, isActive) =>
      Effect.gen(function* () {
        for (const [index, chosen] of CHOSEN_IDS.entries()) {
          const response = yield* post(
            "/rpc",
            `${JSON.stringify({
              _tag: "Request",
              headers: [],
              id: `create_${String(index)}`,
              payload: { input: createInput(`rpc-${String(index)}`, chosen) },
              tag: "CreateWorkspace",
            })}\n`,
          );
          expect(response.status).toBe(200);
          expect(response.text).toContain('"Success"');
          expect(response.text).not.toContain(chosen);
          expect(response.text).toMatch(/"workspaceId":"ws_[0-9a-f]{32}"/u);
          const active = yield* isActive(chosen);
          expect(active).toBe(false);
        }
      }),
    ),
  );
});
