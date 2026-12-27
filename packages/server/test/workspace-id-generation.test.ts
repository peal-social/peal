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
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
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
const otherOwnerId = UserId.make("usr_ws_id_other");
const GENERATED_WORKSPACE_ID = /^ws_[0-9a-f]{32}$/u;

const BootstrapResponse = Schema.Struct({ workspaceId: Schema.String });

const CommandResponse = Schema.Struct({
  reply: Schema.Struct({ workspaceId: Schema.String }),
  stream: Schema.String,
});

type IsActive = (workspaceId: string) => Effect.Effect<boolean>;

interface Memberships {
  /** The workspaces whose membership could not be saved. */
  readonly failed: Set<string>;
  /** While true, saving a membership fails as it does when the database is unreachable. */
  failing: boolean;
  list: (userId: string) => Effect.Effect<readonly string[]>;
}

const makeRoutes = (memberships: Memberships, onReady: (isActive: IsActive) => void) => {
  const store = Layer.effect(
    OperationalStore,
    Effect.map(OperationalStore, (inner) => {
      memberships.list = (userId) =>
        inner.listMembershipsForUser(userId).pipe(
          Effect.map((rows) => rows.map((row) => row.workspaceId)),
          Effect.orDie,
        );

      return {
        ...inner,
        upsertMembership: (membership: Parameters<typeof inner.upsertMembership>[0]) => {
          if (memberships.failing) {
            memberships.failed.add(membership.workspaceId);

            return Effect.fail(new OperationalStoreError({ reason: "unreachable" }));
          }

          return inner.upsertMembership(membership);
        },
      };
    }),
  ).pipe(Layer.provide(OperationalStoreMemory));
  const core = Layer.mergeAll(
    AuthServiceMemory,
    store,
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
      yield* auth.registerSession({ secondFactor: true, token: "other", userId: otherOwnerId });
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
    post: (
      path: string,
      body: string,
      token?: string,
    ) => Effect.Effect<{ status: number; text: string }>,
    isActive: IsActive,
    memberships: Memberships,
  ) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      let isActive: IsActive = () => Effect.die("The server has not started");
      const memberships: Memberships = {
        failed: new Set(),
        failing: false,
        list: () => Effect.succeed([]),
      };
      const routes = makeRoutes(memberships, (ready) => {
        isActive = ready;
      });
      const { dispose, handler } = HttpRouter.toWebHandler(routes, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      return yield* use(
        (path, body, token = "person") =>
          Effect.promise(async () => {
            const response = await handler(
              new Request(`https://api.peal.example${path}`, {
                body,
                headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
                method: "POST",
              }),
            );

            return { status: response.status, text: await response.text() };
          }),
        (workspaceId) => isActive(workspaceId),
        memberships,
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

  it.effect(
    "returns the same workspace when CreateWorkspace is sent again with its commandId",
    () =>
      withServer((post) =>
        Effect.gen(function* () {
          const create = ({
            commandId,
            owner,
            slug,
            token,
          }: {
            readonly commandId: string;
            readonly owner: string;
            readonly slug: string;
            readonly token: string;
          }) =>
            post(
              "/v1/CreateWorkspace",
              JSON.stringify({ commandId, input: { ...createInput(slug), ownerId: owner } }),
              token,
            );
          const idOf = (text: string) =>
            Schema.decodeSync(Schema.fromJsonString(CommandResponse))(text).reply.workspaceId;

          const first = yield* create({
            commandId: "cmd_1",
            owner: ownerId,
            slug: "retry",
            token: "person",
          });
          const retry = yield* create({
            commandId: "cmd_1",
            owner: ownerId,
            slug: "retry",
            token: "person",
          });
          expect([first.status, retry.status]).toEqual([200, 200]);
          expect(idOf(first.text)).toMatch(GENERATED_WORKSPACE_ID);
          expect(retry.text).toBe(first.text);

          const changed = yield* create({
            commandId: "cmd_1",
            owner: ownerId,
            slug: "another-slug",
            token: "person",
          });
          expect(changed.status).not.toBe(200);
          expect(changed.text).toContain("CommandIdReused");

          const next = yield* create({
            commandId: "cmd_2",
            owner: ownerId,
            slug: "retry",
            token: "person",
          });
          const otherPerson = yield* create({
            commandId: "cmd_1",
            owner: otherOwnerId,
            slug: "retry",
            token: "other",
          });
          const ids = [first, next, otherPerson].map((response) => idOf(response.text));
          expect(new Set(ids).size).toBe(3);
        }),
      ),
  );

  it.effect("repairs a creation whose membership could not be saved when it is retried", () =>
    withServer((post, isActive, memberships) =>
      Effect.gen(function* () {
        const body = JSON.stringify({ commandId: "cmd_repair", input: createInput("repair") });
        memberships.failing = true;
        const first = yield* post("/v1/CreateWorkspace", body);
        expect(first.status).toBe(500);
        const missing = yield* memberships.list(ownerId);
        expect(missing).toEqual([]);

        memberships.failing = false;
        const retry = yield* post("/v1/CreateWorkspace", body);
        expect(retry.status).toBe(200);
        const { workspaceId } = Schema.decodeSync(Schema.fromJsonString(CommandResponse))(
          retry.text,
        ).reply;
        const saved = yield* memberships.list(ownerId);
        expect(saved).toEqual([workspaceId]);
        expect([...memberships.failed]).toEqual([workspaceId]);
        const active = yield* isActive(workspaceId);
        expect(active).toBe(true);
      }),
    ),
  );
});
