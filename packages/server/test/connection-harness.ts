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
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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

export const decodeRequestBody = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";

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

export const xConfig = {
  xClientId: Option.some("x_peal_client"),
  xClientSecret: Option.some(Redacted.make("x_peal_secret_1234")),
};

export const metaConfig = {
  metaAppId: Option.some("meta_claims_app"),
  metaAppSecret: Option.some(Redacted.make("meta_claims_secret")),
};

export const X_CALLBACK = "/api/oauth/social/x/callback";

/** A fake X where the authorization code names the account that signed in. */
export const fakeX =
  (beforeToken: Effect.Effect<unknown> = Effect.void) =>
  (request: HttpClientRequest.HttpClientRequest): FakeHttpReply | Effect.Effect<FakeHttpReply> => {
    if (request.url === "https://api.x.com/2/oauth2/token") {
      const code = new URLSearchParams(decodeRequestBody(request)).get("code") ?? "none";

      return beforeToken.pipe(
        Effect.as(
          jsonReply({
            access_token: `tok_${code}`,
            expires_in: 7200,
            refresh_token: `ref_${code}`,
            scope: "tweet.read tweet.write users.read media.write offline.access",
          }),
        ),
      );
    }
    if (request.url === "https://api.x.com/2/users/me") {
      const id = (request.headers["authorization"] ?? "").replace("Bearer tok_", "");

      return jsonReply({ data: { id, name: id, username: id } });
    }

    return jsonReply({}, 404);
  };

/** A fake Meta with one ad account. */
export const fakeMetaAds = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply => {
  const { pathname } = new URL(request.url);
  if (pathname.endsWith("/oauth/access_token")) {
    return jsonReply({ access_token: "meta_ads_token", expires_in: 5_184_000 });
  }
  if (pathname.endsWith("/me/adaccounts")) {
    return jsonReply({
      data: [{ account_id: "4242", currency: "USD", id: "act_4242", name: "Northstar Ads" }],
    });
  }

  return jsonReply({ id: "meta_user_claims", name: "Northstar Owner" });
};

export const xAdsConfig = {
  xAdsConsumerKey: Option.some("x_ads_claims_key"),
  xAdsConsumerSecret: Option.some(Redacted.make("x_ads_claims_secret")),
  xAdsEnabled: true,
};

/** A fake X Ads (OAuth 1.0a) with one ad account. */
export const fakeXAds = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply => {
  const { pathname } = new URL(request.url);
  if (pathname.endsWith("/oauth/request_token")) {
    return {
      body: "oauth_token=x_ads_request&oauth_token_secret=x_ads_request_secret&oauth_callback_confirmed=true",
      status: 200,
    };
  }
  if (pathname.endsWith("/oauth/access_token")) {
    return { body: "oauth_token=x_ads_access&oauth_token_secret=x_ads_secret", status: 200 };
  }
  if (pathname.endsWith("/12/accounts")) {
    return jsonReply({ data: [{ deleted: false, id: "18ce5claims", name: "Northstar X Ads" }] });
  }

  return jsonReply({ data: [{ currency: "USD", id: "fi_claims" }] });
};

type PealClient = (typeof PealApi.Client)["Service"];

export const makeConnectionHarness = (input: {
  readonly config?: Partial<ServerConfigValues>;
  readonly onOutbound?: Parameters<typeof PublicHttpFake>[0];
  /** Changes the domain client the HTTP routes call. */
  readonly wrapPeal?: (base: PealClient) => PealClient;
  readonly wrapStore?: (base: OperationalStoreShape) => OperationalStoreShape;
}) =>
  Effect.gen(function* () {
    const fakeHttp = PublicHttpFake(input.onOutbound ?? (() => ({ body: "{}", status: 200 })));
    const config = ServerConfigTest({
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
      config,
      fakeHttp,
      storeLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
      AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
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
    const routesLayer =
      input.wrapPeal === undefined
        ? sharedLayer
        : Layer.succeedContext(
            Context.add(
              sharedCtx,
              PealApi.Client,
              input.wrapPeal(Context.get(sharedCtx, PealApi.Client)),
            ),
          );
    const httpLayer = PealFullServerRoutes.pipe(Layer.provide(routesLayer));
    const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const request = (path: string, init?: RequestInit) =>
      Effect.promise(() => handler(new Request(`https://api.peal.social${path}`, init)));

    return { req: request, runtime, sharedLayer };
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
  request: ConnectionHarness["req"],
  path: string,
  headers: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const response = yield* request(path, { body: "{}", headers, method: "POST" });
    expect(response.status).toBe(200);
    const raw = yield* Effect.promise(() => response.json());
    const { state } = Schema.decodeUnknownSync(StartResponseSchema)(raw);

    return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", state };
  });

/** Finishes an OAuth flow and returns the query the browser is redirected with. */
export const finishOAuthFlow = (
  request: ConnectionHarness["req"],
  input: {
    readonly callbackPath: string;
    readonly code: string;
    /** What a network sends back beside, or instead of, `code`. */
    readonly query?: Readonly<Record<string, string>>;
  },
  started: { readonly cookie: string; readonly state: string },
) =>
  Effect.gen(function* () {
    const query = new URLSearchParams({ ...input.query, code: input.code, state: started.state });
    const response = yield* request(`${input.callbackPath}?${query.toString()}`, {
      headers: { cookie: started.cookie },
    });
    expect(response.status).toBe(302);

    return new URL(response.headers.get("location") ?? "").searchParams;
  });

const CreatedResponse = Schema.Struct({ data: Schema.Struct({ id: Schema.String }) });

/** Creates a customer and a connect session for one X account, and returns the session ID. */
export const createSocialSession = (
  request: ConnectionHarness["req"],
  headers: Readonly<Record<string, string>>,
) =>
  Effect.gen(function* () {
    const profileRes = yield* request("/v1/profiles", {
      body: JSON.stringify({ displayName: "Northstar Client", externalId: "ext_claims" }),
      headers,
      method: "POST",
    });
    const rawProfile = yield* Effect.promise(() => profileRes.json());
    const profile = Schema.decodeUnknownSync(CreatedResponse)(rawProfile);
    const sessionRes = yield* request("/v1/connect-sessions", {
      body: JSON.stringify({
        platform: "x",
        profileId: profile.data.id,
        redirectUrl: "https://customer.example/callback",
      }),
      headers,
      method: "POST",
    });
    expect(sessionRes.status).toBe(200);

    const rawSession = yield* Effect.promise(() => sessionRes.json());

    return Schema.decodeUnknownSync(CreatedResponse)(rawSession).data.id;
  });
