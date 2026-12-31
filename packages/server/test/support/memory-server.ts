import { Internals } from "@alchemy.run/domain/Model";
import type {
  MediaLibrary,
  MemberDirectory,
  Session,
  ShareLinkIssuer,
  StoredMedia,
} from "@peal/domain";
import { CreateWorkspace, PealApi } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import type { WorkspaceRole } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { resolveOncePerTurn } from "../../src/auth/AuthContext.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../../src/auth/AuthService.ts";
import { TokenVaultLive } from "../../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  sha256Hex,
} from "../../src/db/OperationalStore.ts";
import { PealServerRoutes } from "../../src/http/PealHttpServer.ts";
import { PublicVisitorRoutes } from "../../src/http/PublicVisitorRoutes.ts";
import type { RequestLimitValues } from "../../src/http/RequestLimits.ts";
import { RequestLimits } from "../../src/http/RequestLimits.ts";
import { MailerMemory, ReconnectAlertsLive } from "../../src/mail/Mailer.ts";
import { McpSessionLimits } from "../../src/mcp/McpSessions.ts";
import { MediaStorageMemory } from "../../src/media/MediaStorage.ts";
import { PublicHttpLive } from "../../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../../src/runtime/PealRuntime.ts";
import { StoredPosts } from "../../src/runtime/StoredPosts.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../../src/telemetry/PostHogService.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** An expiry a review or connect link may have: links last at most 30 days. */
export const inAWeek = () => DateTime.formatIso(DateTime.add(DateTime.nowUnsafe(), { days: 7 }));

/** The digest under which the server stores the review or connect link of a reply. */
export const linkDigestIn = (reply: string): Effect.Effect<string> =>
  sha256Hex(/\/(?:review|connect)\/((?:rev|con)_[0-9a-f]{40})/u.exec(reply)?.[1] ?? "no link");

/** Answers from the request's memo when it can, as the live `AuthService` does. */
const AuthWithMemo = Layer.effect(
  AuthService,
  Effect.map(AuthService, (inner) => ({
    ...inner,
    resolveHeaders: resolveOncePerTurn(inner.resolveHeaders),
    trustedProxyHeader: "cf-connecting-ip" as const,
  })),
).pipe(Layer.provide(AuthServiceMemory));

/** The whole server in memory: its HTTP routes, and the services behind them. */
export const startMemoryServer = (options?: {
  readonly authLayer?: Layer.Layer<AuthService>;
  readonly limits?: Partial<RequestLimitValues>;
  readonly mcpSessions?: Partial<Context.Service.Shape<typeof McpSessionLimits>>;
  readonly runtime?: Parameters<typeof makePealRuntimeInMemory>[0];
  readonly sessionLayer?: Layer.Layer<
    MediaLibrary | MemberDirectory | Session | ShareLinkIssuer | StoredMedia,
    never,
    AuthService
  >;
  readonly storeLayer?: Layer.Layer<OperationalStore>;
}) =>
  Effect.gen(function* () {
    const runtime = makePealRuntimeInMemory(options?.runtime);
    const coreInfra = Layer.mergeAll(
      options?.authLayer ?? AuthWithMemo,
      options?.storeLayer ?? OperationalStoreMemory,
      MailerMemory,
      MediaStorageMemory,
      PostHogServiceMemory,
      PublicHttpLive(),
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        strictDomainSync: true,
      }),
    );
    const infra = Layer.mergeAll(coreInfra, TokenVaultLive.pipe(Layer.provide(coreInfra)));
    const externals = Layer.mergeAll(
      options?.sessionLayer ?? SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      makePaymentProviderMemory().layer,
      makePublishDispatcherMemory().layer,
      makeAdExecutorMemory().layer,
    ).pipe(Layer.provide(infra));
    const context = yield* Layer.build(
      Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals))),
    );
    const services = yield* Effect.all(
      {
        auth: AuthService,
        internals: Internals,
        peal: PealApi.Client,
        store: OperationalStore,
        storedPosts: StoredPosts,
      },
      { concurrency: 1 },
    ).pipe(Effect.provide(context));

    const limits = Layer.mergeAll(
      Layer.effect(
        RequestLimits,
        Effect.map(RequestLimits, (defaults) => ({ ...defaults, ...options?.limits })),
      ),
      Layer.effect(
        McpSessionLimits,
        Effect.map(McpSessionLimits, (defaults) => ({ ...defaults, ...options?.mcpSessions })),
      ),
    );
    const { dispose, handler } = HttpRouter.toWebHandler(
      Layer.mergeAll(PealServerRoutes, PublicVisitorRoutes).pipe(
        Layer.provide([limits, Layer.succeedContext(context)]),
      ),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const post = (
      path: string,
      { body, token }: { readonly body: string; readonly token: string },
    ) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`https://api.peal.example${path}`, {
            body,
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            method: "POST",
          }),
        );

        return { status: response.status, text: await response.text() };
      });

    return {
      ...services,
      /** Creates a workspace under a known id, from inside the server: HTTP callers can't pick one. */
      createWorkspace: (
        token: string,
        input: { readonly id: string; readonly name: string; readonly ownerId: string },
        commandId?: string,
      ) =>
        services.peal.CreateWorkspace(
          new CreateWorkspace({
            name: input.name,
            ownerId: UserId.make(input.ownerId),
            slug: input.name.toLowerCase(),
            timeZone: TimeZone.make("UTC"),
            workspaceId: WorkspaceId.make(input.id),
          }),
          {
            headers: { authorization: `Bearer ${token}` },
            ...(commandId === undefined ? {} : { commandId }),
          },
        ),
      handler,
      post,
      rpc: (token: string, messages: readonly Schema.Json[]) =>
        post("/rpc", {
          body: messages.map((message) => `${encodeJson(message)}\n`).join(""),
          token,
        }),
      runtime,
      /** Sends a command over `/v1`, as an SDK does. */
      send: (token: string, command: string, input: Schema.Json, commandId?: string) =>
        post(`/v1/${command}`, {
          body: encodeJson(commandId === undefined ? { input } : { commandId, input }),
          token,
        }),
      /** Signs `userId` in under `token`, in `workspaceId` when it is given a role. */
      signIn: (
        token: string,
        userId: string,
        workspace?: { readonly id: string; readonly role: WorkspaceRole },
      ) =>
        services.auth.registerSession({
          email: `${userId}@peal.example`,
          emailVerified: true,
          secondFactor: true,
          token,
          userId: UserId.make(userId),
          ...(workspace === undefined
            ? {}
            : { role: workspace.role, workspaceId: WorkspaceId.make(workspace.id) }),
        }),
    };
  });
