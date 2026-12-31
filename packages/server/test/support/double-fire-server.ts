import { CreateWorkspace, InitializeBilling, PealApi } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import type { AdNetworkAdapter } from "../../src/adapters/ads/AdAdapter.ts";
import { AdAdapterRegistry } from "../../src/adapters/ads/AdAdapter.ts";
import type { SocialPlatformAdapter } from "../../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../../src/auth/AuthService.ts";
import {
  PealBetterAuth,
  PealBetterAuthLive,
  SamlDnsTxtResolver,
} from "../../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStorePostgres } from "../../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreLive } from "../../src/db/PlatformStore.ts";
import { PealFullServerRoutes } from "../../src/http/PealHttpServer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../../src/mail/Mailer.ts";
import { MediaStorage, MediaStorageMemory } from "../../src/media/MediaStorage.ts";
import type { FakeHttpReply } from "../../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, PealRuntimePostgres } from "../../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../../src/runtime/PostgresClusterRuntime.ts";
import { PostHogService, PostHogServiceMemory } from "../../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../../src/workers/PostDispatchWorker.ts";
import {
  blueskyIdentityReply,
  fakeMetaAds,
  fakeX,
  jsonReply,
  metaConfig,
  xConfig,
} from "../connection-harness.ts";
import { makeFakeStripeAccount } from "./fake-stripe.ts";
import { makeRendezvous } from "./rendezvous.ts";

export const API_URL = "https://api.peal.example";
export const STRIPE_WEBHOOK_SECRET = "whsec_double_fire";
export const RESEND_WEBHOOK_SECRET = `whsec_${btoa("double_fire_resend_secret_32byte")}`;

/** Starts as a GIF file does, which is all that is checked. */
const SYNTHETIC_GIF = "GIF89a synthetic";

const PDS = "https://pds.example";

const blueskyJwt = (did: string): string => {
  const encode = (value: Schema.Json) => btoa(JSON.stringify(value)).replaceAll("=", "");

  return `${encode({ alg: "none" })}.${encode({ exp: 4_102_444_800, sub: did })}.sig`;
};

/** A Bluesky server where the identifier names the account. */
const fakeBluesky = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply | null => {
  const url = new URL(request.url);
  if (url.pathname === "/xrpc/com.atproto.server.createSession") {
    const body =
      request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "{}";
    const handle = /"identifier":"([^"]+)"/u.exec(body)?.[1] ?? "none.example";
    const did = `did:plc:${handle.replaceAll(/[^a-z0-9]/gu, "")}`;

    return jsonReply({ accessJwt: blueskyJwt(did), did, handle, refreshJwt: blueskyJwt(did) });
  }
  if (url.pathname === "/xrpc/com.atproto.server.refreshSession") {
    const did = (request.headers["authorization"] ?? "").replace("Bearer ", "");
    const handle = "renewed.example";

    return jsonReply({ accessJwt: blueskyJwt(did), did, handle, refreshJwt: did });
  }
  const handle =
    url.searchParams.get("handle") ??
    (url.hostname === "plc.directory"
      ? decodeURIComponent(url.pathname.slice(1))
          .replace("did:plc:", "")
          .replace("example", ".example")
      : null);

  return handle === null
    ? null
    : blueskyIdentityReply(request, [
        { did: `did:plc:${handle.replaceAll(/[^a-z0-9]/gu, "")}`, handle, pds: PDS },
      ]);
};

/** An ad change with this value gets no answer from the ad network. */
export const UNANSWERED_VALUE = "unanswered";

/** A person who owns one workspace, and the credentials they send. */
export interface World {
  readonly apiKey: string;
  readonly email: string;
  /** Ends every id of this world, so the same operation in another world touches nothing here. */
  readonly tag: string;
  readonly owner: string;
  readonly person: string;
  readonly userId: UserId;
  readonly workspaceId: WorkspaceId;
}

/** The whole production route tree on PostgreSQL, with every call to the outside recorded. */
export const startDoubleFireServer = (databaseUrl: string) =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const rendezvous = makeRendezvous();
    const stripe = makeFakeStripeAccount(Math.floor(nowMs / 1000));
    const outbound: string[] = [];
    const published: string[] = [];
    const dnsTxt = new Map<string, readonly (readonly string[])[]>();
    const adExecutor = makeAdExecutorMemory({ unansweredValue: UNANSWERED_VALUE });
    const payments = makePaymentProviderMemory();

    const answer = (
      request: HttpClientRequest.HttpClientRequest,
    ): FakeHttpReply | Effect.Effect<FakeHttpReply> => {
      const url = new URL(request.url);
      const fromStripe = stripe.answer(request);
      if (fromStripe !== null) {
        return fromStripe;
      }
      if (url.hostname === "hooks.example") {
        outbound.push(`webhook ${request.headers["webhook-id"] ?? "without an id"}`);

        return jsonReply({ ok: true });
      }
      if (request.method !== "GET") {
        outbound.push(`${request.method} ${url.hostname}${url.pathname}`);
      }
      if (url.hostname === "files.example") {
        return { body: SYNTHETIC_GIF, headers: { "content-type": "image/gif" }, status: 200 };
      }
      if (url.hostname === "api.x.com") {
        return fakeX()(request);
      }
      if (url.hostname === "graph.facebook.com") {
        return fakeMetaAds(request);
      }

      return fakeBluesky(request) ?? jsonReply({});
    };

    const adapter: SocialPlatformAdapter = {
      fetchNativePosts: ({ externalAccountId }) =>
        rendezvous.meet("adapter.fetchNativePosts").pipe(
          Effect.as([
            {
              clicks: 1,
              comments: 2,
              externalPostId: `native_${externalAccountId}`,
              impressions: 100,
              likes: 3,
              permalink: "https://social.example/post",
              platform: "linkedin",
              publishedAtIso: new Date(nowMs - 3_600_000).toISOString(),
              reach: 90,
              saves: 0,
              shares: 1,
              source: "native",
              views: 80,
            },
          ]),
        ),
      platform: "linkedin",
      publish: ({ text }) =>
        rendezvous.meet("adapter.publish").pipe(
          Effect.andThen(
            Effect.sync(() => {
              published.push(text);

              return {
                externalPostId: `ext_${String(published.length)}`,
                liveVerified: true,
                mode: "direct" as const,
                permalink: "https://social.example/post",
                platform: "linkedin" as const,
                threadIds: [],
                warnings: [],
              };
            }),
          ),
        ),
      verifyLive: (_credentials, externalPostId) =>
        rendezvous.meet("adapter.verifyLive").pipe(
          Effect.as({
            externalPostId,
            platform: "linkedin",
            publiclyVisible: true,
            verified: true,
          }),
        ),
    };

    const adAdapter: AdNetworkAdapter = {
      applyAndVerify: () => Effect.die("Ad changes go through the recorded executor"),
      fetchCampaignSnapshots: ({ attributionWindow, conversionAction, credentials }) =>
        rendezvous.meet("adapter.fetchCampaignSnapshots").pipe(
          Effect.as([
            {
              attributionWindow,
              campaignName: "Synthetic",
              clicks: 10,
              conversionAction,
              conversions: 1,
              conversionValueUsdCents: 500,
              currency: "USD",
              externalCampaignId: `campaign_${credentials.externalAccountId}`,
              impressions: 1000,
              network: "meta",
              spendUsdCents: 700,
            },
          ]),
        ),
      fetchRunningBudgets: () => Effect.succeed([]),
      network: "meta",
      readCampaignBudget: () => Effect.die("Budgets are read by the recorded executor"),
      rollbackChange: () => Effect.die("Ad changes go through the recorded executor"),
    };

    const sql = makePostgresSqlLayer(Redacted.make(databaseUrl), 24);
    const lineUp = <I, S extends object, R>(
      service: Context.Service<I, S>,
      layer: Layer.Layer<I, unknown, R>,
      name: string,
    ) =>
      Layer.effect(
        service,
        Effect.map(service, (inner) => rendezvous.lineUp(name, inner)),
      ).pipe(Layer.provide(layer), Layer.orDie);
    const http = PublicHttpFake((request) =>
      Effect.gen(function* () {
        yield* rendezvous.meet(`http ${request.method} ${new URL(request.url).pathname}`);
        const reply = answer(request);

        return Effect.isEffect(reply) ? yield* reply : reply;
      }),
    );
    const config = ServerConfigTest({
      apiUrl: API_URL,
      appUrl: "https://app.peal.example",
      billingEnabled: true,
      resendWebhookSecret: Option.some(Redacted.make(RESEND_WEBHOOK_SECRET)),
      // Files go through the server, which then has an upload route of its own.
      s3AccessKeyId: Option.none(),
      s3SecretAccessKey: Option.none(),
      strictDomainSync: true,
      stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_double")),
      stripePriceAgency: Option.some("price_agency"),
      stripePricePro: Option.some("price_pro"),
      stripePriceScale: Option.some("price_scale"),
      stripeWebhookSecret: Option.some(Redacted.make(STRIPE_WEBHOOK_SECRET)),
      threadsAppSecret: Option.some(Redacted.make("threads_double_secret")),
      ...metaConfig,
      ...xConfig,
    });
    const base = Layer.mergeAll(
      sql,
      config,
      http,
      MailerMemory,
      PostHogServiceMemory,
      lineUp(OperationalStore, OperationalStorePostgres.pipe(Layer.provide(sql)), "store"),
      lineUp(PlatformStore, PlatformStoreLive.pipe(Layer.provide(sql)), "platform"),
      lineUp(MediaStorage, MediaStorageMemory, "media"),
      Layer.succeed(SamlDnsTxtResolver, async (host) => dnsTxt.get(host) ?? []),
      Layer.succeed(SocialAdapterRegistry, { all: [adapter], get: () => adapter }),
      Layer.succeed(AdAdapterRegistry, { get: () => adAdapter }),
    );
    const sessions = Layer.mergeAll(
      PealBetterAuthLive.pipe(Layer.provide(base), Layer.orDie),
      TokenVaultLive.pipe(Layer.provide(base)),
    );
    const infra = Layer.mergeAll(
      base,
      sessions,
      AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, sessions))),
      AdCredentialStoreVaultLive.pipe(Layer.provide(sessions)),
    );
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureCascadeLive,
      ReconnectAlertsLive,
      payments.layer,
      PublishDispatcherLive,
      adExecutor.layer,
    ).pipe(Layer.provide(infra));
    const context = yield* Layer.build(
      Layer.mergeAll(
        infra,
        externals,
        PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sql, externals))),
      ),
    );
    const { dispose, handler } = HttpRouter.toWebHandler(
      PealFullServerRoutes.pipe(Layer.provide(Layer.succeedContext(context))),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    // Better Auth stores what its tokens are for with the first app it registers.
    yield* Context.get(context, PealBetterAuth).registerOAuthApp({
      name: "Warm up",
      redirectUri: "https://client.example/callback",
      scopes: ["workspace:read"],
    });

    const auth = Context.get(context, AuthService);
    const peal = Context.get(context, PealApi.Client);
    const store = Context.get(context, OperationalStore);
    const mailer = Context.get(context, Mailer);
    const posthog = Context.get(context, PostHogService);

    /** Creates a person and their workspace, with an API key and a paid-size account limit. */
    const makeWorld = (tag: string) =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make(`ws_${tag}`);
        const userId = UserId.make(`usr_${tag}`);
        const email = `${tag}@peal.example`;
        const world: World = {
          apiKey: `peal_sk_${tag}`,
          email,
          owner: `owner_${tag}`,
          person: `person_${tag}`,
          tag,
          userId,
          workspaceId,
        };
        const person = { email, emailVerified: true, secondFactor: true, userId };
        yield* auth.registerSession({ ...person, token: world.person });
        yield* auth.registerSession({ ...person, role: "owner", token: world.owner, workspaceId });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: `Workspace ${tag}`,
            ownerId: userId,
            slug: `slug-${tag}`,
            timeZone: TimeZone.make("UTC"),
            workspaceId,
          }),
          { headers: Headers.fromInput({ authorization: `Bearer ${world.person}` }) },
        );
        yield* peal
          .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId }), {
            headers: yield* auth.internalSystemHeaders("double-fire-setup"),
          })
          .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
        yield* auth.registerApiKey({
          apiKeyId: ApiKeyId.make(`key_${tag}`),
          revoked: false,
          role: "owner",
          scopes: [
            "workspace:read",
            "workspace:write",
            "workspace:publish",
            "ads:read",
            "ads:propose",
          ],
          secret: world.apiKey,
          userId,
          workspaceId,
        });

        return world;
      });

    /** Everything that left the server so far, a mail sent again under its key counted once. */
    const sentOut = Effect.gen(function* () {
      const emails = yield* mailer.getSentEmails;
      const events = yield* posthog.getCapturedEvents;
      const erased = yield* posthog.getErasures;
      const executions = yield* adExecutor.getExecutions();
      const paid = yield* payments.getActions();

      return [
        ...new Set(
          emails.map(
            ({ email, idempotencyKey, id, to }) =>
              `mail ${email.kind} ${to} ${idempotencyKey ?? id}`,
          ),
        ),
        ...events.map(({ distinctId, event }) => `event ${event} ${distinctId}`),
        ...executions.map(({ kind, proposalId }) => `ads ${kind} ${proposalId}`),
        ...paid.map(({ kind, targetId }) => `payment ${kind} ${targetId}`),
        ...stripe.changes.map((change) => `stripe ${change}`),
        ...erased.map((person) => `erase ${person}`),
        ...outbound,
        ...published.map((text) => `publish ${text}`),
      ];
    });

    return {
      auth,
      context,
      dnsTxt,
      handler,
      makeWorld,
      mailer,
      peal,
      rendezvous,
      sentOut,
      store,
      stripe,
    };
  });

export type DoubleFireServer = Effect.Success<ReturnType<typeof startDoubleFireServer>>;
