import { expect } from "@effect/vitest";
import {
  ConfigureXGuardrail,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  InitializeBilling,
  PealApi,
  SchedulePost,
  SetByoXAppConfigured,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import type { WorkspaceId } from "@peal/shared/Ids";
import { ApiKeyId, PostId, PostTargetId, SocialAccountId, UserId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  AdAdapterRegistryLive,
  AdExecutorLive,
  SocialAdapterRegistryLive,
} from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfigValues } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const utf8Decoder = new TextDecoder();

export const decodeRequestBody = (req: HttpClientRequest.HttpClientRequest): string =>
  req.body._tag === "Uint8Array" ? utf8Decoder.decode(req.body.body) : "";

export const jsonReply = (body: Schema.Json, status = 200): FakeHttpReply => ({
  body: JSON.stringify(body),
  status,
});

export interface FakeBlueskyAccount {
  readonly did: string;
  /** Handle published in the DID document. */
  readonly handle: string;
  /** DID the handle resolves to. Defaults to the account's own DID. */
  readonly handleResolvesTo?: string;
  /** Server the DID document names as the account's PDS. */
  readonly pds: string;
}

/** Answers the public identity lookups (DID document and handle) for a set of synthetic accounts. */
export const blueskyIdentityReply = (
  request: HttpClientRequest.HttpClientRequest,
  accounts: readonly FakeBlueskyAccount[],
): FakeHttpReply | null => {
  const url = new URL(request.url);

  if (url.pathname === "/xrpc/com.atproto.identity.resolveHandle") {
    const queryHandle = url.searchParams.get("handle");
    const found = accounts.find((account) => account.handle === queryHandle);

    return found === undefined
      ? jsonReply({ error: "InvalidRequest", message: "Unable to resolve handle" }, 400)
      : jsonReply({ did: found.handleResolvesTo ?? found.did });
  }

  const isWebDid = url.pathname === "/.well-known/did.json";
  if (url.hostname !== "plc.directory" && !isWebDid) {
    return null;
  }

  const did = isWebDid ? `did:web:${url.hostname}` : decodeURIComponent(url.pathname.slice(1));
  const account = accounts.find((candidate) => candidate.did === did);

  return account === undefined
    ? jsonReply({ message: "DID not registered" }, 404)
    : jsonReply({
        alsoKnownAs: [`at://${account.handle}`],
        id: account.did,
        service: [
          {
            id: "#atproto_pds",
            serviceEndpoint: account.pds,
            type: "AtprotoPersonalDataServer",
          },
        ],
      });
};

export const makeConnectionHarness = (input: {
  readonly config?: Partial<ServerConfigValues>;
  readonly onOutbound?: Parameters<typeof PublicHttpFake>[0];
  readonly wrapStore?: (base: OperationalStoreShape) => OperationalStoreShape;
}) =>
  Effect.gen(function* () {
    const fakeHttp = PublicHttpFake(input.onOutbound ?? (() => ({ body: "{}", status: 200 })));
    const cfg = ServerConfigTest({
      apiUrl: "https://api.peal.social",
      appUrl: "https://app.peal.social",
      billingEnabled: true,
      ...input.config,
    });
    const { wrapStore } = input;
    const storeLayer =
      wrapStore === undefined
        ? OperationalStoreMemory
        : Layer.effect(OperationalStore, Effect.map(OperationalStore, wrapStore)).pipe(
            Layer.provide(OperationalStoreMemory),
          );

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const baseInfra = Layer.mergeAll(
      cfg,
      fakeHttp,
      storeLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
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
      AdExecutorLive,
    ).pipe(Layer.provide(fullInfra));
    const appLayer = Layer.mergeAll(
      fullInfra,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const sharedCtx = yield* Layer.build(appLayer);
    const sharedLayer = Layer.succeedContext(sharedCtx);
    const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
    const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const req = (path: string, init?: RequestInit) =>
      Effect.promise(() => handler(new Request(`https://api.peal.social${path}`, init)));

    return { req, runtime, sharedLayer };
  });

type ConnectionHarness = Effect.Success<ReturnType<typeof makeConnectionHarness>>;

/** Creates a workspace with one human owner, a session (`<prefix>_owner`) and an API key. */
export const seedConnectionWorkspace = (input: {
  readonly prefix: string;
  readonly tier?: PlanTier;
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const store = yield* OperationalStore;
    const peal = yield* PealApi.Client;
    const { prefix, workspaceId } = input;
    const ownerId = UserId.make(`usr_${prefix}`);

    yield* store.upsertMembership({
      email: `${prefix}@peal.example`,
      mfaEnabled: true,
      name: "Connection Owner",
      role: "owner",
      userId: ownerId,
      workspaceId,
    });
    yield* store.upsertWorkspaceBilling({
      billingEnabled: true,
      byoXAppConfigured: false,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      tier: input.tier ?? "free",
      workspaceId,
    });
    yield* auth.registerSession({
      secondFactor: true,
      token: `${prefix}_person`,
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: `${prefix}_owner`,
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make(`key_${prefix}`),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "workspace:write"],
      secret: `sk_test_synthetic_${prefix}`,
      userId: ownerId,
      workspaceId,
    });
    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Connection Workspace",
        ownerId,
        slug: `ws-${prefix.replaceAll("_", "-")}`,
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: Headers.fromInput({ authorization: `Bearer ${prefix}_person` }) },
    );

    return {
      apiHeaders: {
        authorization: `Bearer sk_test_synthetic_${prefix}`,
        "content-type": "application/json",
      },
      ownerHeaders: {
        authorization: `Bearer ${prefix}_owner`,
        "content-type": "application/json",
      },
      ownerId,
    };
  });

/** Turns on Cloud billing for the workspace and selects the customer's own X app. */
export const selectOwnXApp = (workspaceId: WorkspaceId, prefix: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const sysHeaders = yield* auth.internalSystemHeaders("connection-test-setup");

    yield* peal
      .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId }), {
        headers: sysHeaders,
      })
      .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
    yield* peal.SetByoXAppConfigured(new SetByoXAppConfigured({ configured: true, workspaceId }), {
      headers: sysHeaders,
    });
    yield* peal.ConfigureXGuardrail(
      new ConfigureXGuardrail({ mode: "byoApp", monthlyCapCents: 0, workspaceId }),
      { headers: Headers.fromInput({ authorization: `Bearer ${prefix}_owner` }) },
    );
  });

/** Registers an X account in the domain and the vault, as issued by `oauthClientId`. */
export const seedXAccount = (input: {
  readonly accountId: string;
  readonly expiresInMs?: number;
  readonly oauthClientId: string | null;
  readonly prefix: string;
  readonly workspaceId: WorkspaceId;
  readonly xAnalyticsOptIn?: boolean;
}) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;
    const nowMs = yield* Clock.currentTimeMillis;
    const expiresAtMs = nowMs + (input.expiresInMs ?? 7_200_000);
    const headers = Headers.fromInput({ authorization: `Bearer ${input.prefix}_owner` });
    const socialAccountId = SocialAccountId.make(input.accountId);

    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: input.accountId,
        externalAccountId: `ext_${input.accountId}`,
        handle: `@${input.accountId}`,
        loginKind: null,
        platform: "x",
        socialAccountId,
        tokenExpiresAt: DateTime.makeUnsafe(expiresAtMs),
        vaultRef: `vault:${input.workspaceId}:${input.accountId}`,
        workspaceId: input.workspaceId,
      }),
      { headers },
    );
    if (input.xAnalyticsOptIn === true) {
      yield* peal.SetXAnalyticsOptIn(
        new SetXAnalyticsOptIn({
          enabled: true,
          socialAccountId,
          workspaceId: input.workspaceId,
        }),
        { headers },
      );
    }
    yield* vault.storeSocialCredential({
      accountRefId: input.accountId,
      credentials: {
        accessToken: Redacted.make(`tok_${input.accountId}`),
        externalAccountId: `ext_${input.accountId}`,
        handle: `@${input.accountId}`,
      },
      expiresAtMs,
      oauthClientId: input.oauthClientId,
      platform: "x",
      refreshToken: Redacted.make(`ref_${input.accountId}`),
      scopes: "tweet.read tweet.write offline.access",
      workspaceId: input.workspaceId,
      xAnalyticsOptIn: input.xAnalyticsOptIn ?? false,
    });

    return socialAccountId;
  });

/** Creates an X post that is already due, so the next dispatch run publishes it. */
export const scheduleDueXPost = (input: {
  readonly postId: string;
  readonly prefix: string;
  readonly socialAccountId: SocialAccountId;
  readonly text: string;
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const nowMs = yield* Clock.currentTimeMillis;
    const headers = Headers.fromInput({ authorization: `Bearer ${input.prefix}_owner` });
    const postId = PostId.make(input.postId);

    yield* peal.CreatePost(
      new CreatePost({
        idempotencyKey: `ik_${input.postId}`,
        parts: [{ mediaIds: [], text: input.text }],
        postId,
        targets: [
          {
            options: { platform: "x" },
            platform: "x",
            socialAccountId: input.socialAccountId,
            targetId: PostTargetId.make(`tgt_${input.postId}`),
          },
        ],
        workspaceId: input.workspaceId,
      }),
      { headers },
    );
    yield* peal.SchedulePost(
      new SchedulePost({
        postId,
        scheduledAt: DateTime.makeUnsafe(nowMs - 1000),
        timeZone: TimeZone.make("UTC"),
        workspaceId: input.workspaceId,
      }),
      { headers },
    );

    return postId;
  });

const StartResponseSchema = Schema.Struct({
  authorizationUrl: Schema.String,
  state: Schema.String,
});

/** Starts an OAuth flow and returns what the browser would send back to the callback. */
export const startOAuthFlow = (
  req: ConnectionHarness["req"],
  path: string,
  headers: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const res = yield* req(path, { body: "{}", headers, method: "POST" });
    expect(res.status).toBe(200);
    const raw = yield* Effect.promise(() => res.json());
    const { state } = Schema.decodeUnknownSync(StartResponseSchema)(raw);

    return { cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "", state };
  });

/** Finishes an OAuth flow and returns the query the browser is redirected with. */
export const finishOAuthFlow = (
  req: ConnectionHarness["req"],
  input: { readonly callbackPath: string; readonly code: string },
  started: { readonly cookie: string; readonly state: string },
) =>
  Effect.gen(function* () {
    const res = yield* req(
      `${input.callbackPath}?code=${input.code}&state=${encodeURIComponent(started.state)}`,
      { headers: { cookie: started.cookie } },
    );
    expect(res.status).toBe(302);

    return new URL(res.headers.get("location") ?? "").searchParams;
  });
