import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  ResumeSocialAccount,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import type { SocialPlatformAdapter } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { BillingRoutes } from "../src/http/BillingRoutes.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { paidDailyMailLimit, takeOwnerMail } from "../src/mail/UserMail.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import {
  accountsOverLimit,
  countAccountActivity,
  runAccountLimitsOnce,
} from "../src/workers/AccountLimitsWorker.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import {
  PAUSED_ACCOUNT_REASON,
  PublishJobPayloadSchema,
  runPostDispatchOnce,
} from "../src/workers/PostDispatchWorker.ts";

const OWNER = UserId.make("usr_limits_owner");
const OWNER_HEADERS = Headers.fromInput({ authorization: "Bearer limits_owner" });
const WORKSPACE = WorkspaceId.make("ws_limits_1");

const makeHarness = (billingEnabled = true) => {
  const published: string[] = [];
  const synced: string[] = [];
  const adapter: SocialPlatformAdapter = {
    fetchNativePosts: (credentials) =>
      Effect.sync(() => {
        synced.push(credentials.externalAccountId);

        return [];
      }),
    platform: "bluesky",
    publish: (input) =>
      Effect.sync(() => {
        published.push(input.text);

        return {
          externalPostId: "bsky_1",
          liveVerified: true,
          mode: "direct" as const,
          permalink: "https://bsky.app/post/1",
          platform: "bluesky" as const,
          threadIds: ["bsky_1"],
          warnings: [],
        };
      }),
    verifyLive: (_credentials, externalPostId) =>
      Effect.succeed({
        externalPostId,
        platform: "bluesky" as const,
        publiclyVisible: true,
        verified: true,
      }),
  };
  const runtime = makePealRuntimeInMemory({ manual: true });
  const infra = Layer.mergeAll(
    ServerConfigTest({ appUrl: "https://app.peal.example", billingEnabled }),
    AuthServiceMemory,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    PublicHttpFake(() => Effect.succeed({ body: "{}", status: 200 })),
    Layer.succeed(SocialAdapterRegistry, { all: [adapter], get: () => adapter }),
    AdAdapterRegistryEmpty,
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return {
    layer: Layer.mergeAll(
      infra,
      TokenVaultLive.pipe(Layer.provide(infra)),
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    ),
    published,
    runtime,
    synced,
  };
};

const AdAdapterRegistryEmpty = Layer.succeed(AdAdapterRegistry, {
  get: (network) => Effect.runSync(Effect.die(`No ${network} adapter in this test`)),
});

const accountId = (index: number) => SocialAccountId.make(`sa_limits_${String(index)}`);

const setTier = (tier: PlanTier, workspaceId: WorkspaceId = WORKSPACE) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    yield* store.upsertWorkspaceBilling({
      billingEnabled: true,
      byoXAppConfigured: false,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      tier,
      workspaceId,
    });
  });

/** A workspace with `count` accounts, connected while the plan had room for all of them. */
const seedWorkspace = (count: number) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const peal = yield* PealApi.Client;

    yield* auth.registerSession({ secondFactor: true, token: "limits_owner", userId: OWNER });
    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Northstar Coffee",
        ownerId: OWNER,
        slug: "northstar",
        timeZone: TimeZone.make("UTC"),
        workspaceId: WORKSPACE,
      }),
      { headers: OWNER_HEADERS },
    );
    yield* store.upsertMembership({
      email: "owner@example.com",
      mfaEnabled: true,
      name: "Owner",
      role: "owner",
      userId: OWNER,
      workspaceId: WORKSPACE,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: "limits_owner",
      userId: OWNER,
      workspaceId: WORKSPACE,
    });
    yield* setTier("scale");
    const headers = yield* auth.internalSystemHeaders("seed");

    for (let index = 0; index < count; index += 1) {
      yield* vault.storeSocialCredential({
        accountRefId: accountId(index),
        credentials: {
          accessToken: Redacted.make("synthetic"),
          externalAccountId: `ext_${String(index)}`,
          handle: `@northstar${String(index)}`,
        },
        expiresAtMs: null,
        platform: "bluesky",
        refreshToken: null,
        scopes: "",
        workspaceId: WORKSPACE,
        xAnalyticsOptIn: false,
      });
      yield* peal.ConnectSocialAccount(
        new ConnectSocialAccount({
          displayName: `Northstar ${String(index)}`,
          externalAccountId: `ext_${String(index)}`,
          handle: `@northstar${String(index)}`,
          loginKind: null,
          platform: "bluesky",
          socialAccountId: accountId(index),
          tokenExpiresAt: null,
          vaultRef: `vault:${String(index)}`,
          workspaceId: WORKSPACE,
        }),
        { headers },
      );
    }
  });

const activeAccounts = Effect.gen(function* () {
  const store = yield* OperationalStore;
  const tokens = yield* store.listWorkspaceTokens(WORKSPACE, "social");

  return tokens
    .filter((token) => token.paused !== true)
    .map((token) => token.accountRefId)
    .toSorted();
});

describe("Accounts over the plan limit", () => {
  it.effect("keeps the owner's choices, pauses the rest, and emails the owner once", () => {
    const { layer, runtime } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      const mailer = yield* Mailer;
      const peal = yield* PealApi.Client;
      yield* seedWorkspace(12);
      yield* runtime.control.drain;
      const within = yield* runAccountLimitsOnce;
      expect(within).toStrictEqual({ failed: 0, paused: 0, resumed: 0 });

      const kept = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(accountId);
      yield* store.setKeptAccounts(WORKSPACE, kept);
      yield* setTier("pro");
      const shrunk = yield* runAccountLimitsOnce;
      yield* runtime.control.drain;
      expect(shrunk).toStrictEqual({ failed: 0, paused: 2, resumed: 0 });
      const active = yield* activeAccounts;
      expect(active).toStrictEqual(kept.toSorted());

      const view = yield* peal.WorkspaceConnections.get(WORKSPACE, { headers: OWNER_HEADERS });
      expect(view?.connections[accountId(0)]?.paused).toBe(true);
      expect(view?.connections[accountId(0)]?.status).toBe("active");
      expect(view?.connections[accountId(5)]?.paused).toBe(false);

      const again = yield* runAccountLimitsOnce;
      expect(again.paused).toBe(0);
      const emails = yield* mailer.getSentEmails;
      const paused = emails.filter((sent) => sent.email.kind === "accountsPaused");
      expect(paused).toHaveLength(1);
      expect(paused[0]?.rendered.subject).toBe("2 accounts paused in Northstar Coffee");

      // Going back to a plan that covers them all brings them back without asking.
      yield* setTier("agency");
      const grown = yield* runAccountLimitsOnce;
      yield* runtime.control.drain;
      expect(grown.resumed).toBe(2);
      const restored = yield* activeAccounts;
      expect(restored).toHaveLength(12);
      const after = yield* peal.WorkspaceConnections.get(WORKSPACE, { headers: OWNER_HEADERS });
      expect(after?.connections[accountId(0)]?.paused).toBe(false);

      // Plans can change all day, so this mail has a daily limit too.
      for (let taken = 0; taken < paidDailyMailLimit; taken += 1) {
        yield* takeOwnerMail({
          billingEnabled: true,
          sort: "connection",
          store,
          to: "owner@example.com",
          workspaceId: WORKSPACE,
        });
      }
      yield* setTier("pro");
      const shrunkAgain = yield* runAccountLimitsOnce;
      expect(shrunkAgain.paused).toBe(2);
      const allEmails = yield* mailer.getSentEmails;
      expect(allEmails.filter((sent) => sent.email.kind === "accountsPaused")).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("doesn't resume accounts by itself when that would cost extra", () => {
    const { layer, runtime } = makeHarness();

    return Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      yield* seedWorkspace(102);
      yield* setTier("pro");
      yield* runAccountLimitsOnce;
      yield* setTier("scale");
      const upgraded = yield* runAccountLimitsOnce;
      expect(upgraded.resumed).toBe(0);
      const stillPaused = yield* activeAccounts;
      expect(stillPaused).toHaveLength(10);
      const billed = yield* store.countWorkspaceTokens(WORKSPACE, "social");
      expect(billed).toBe(10);

      yield* peal.ResumeSocialAccount(
        new ResumeSocialAccount({ socialAccountId: accountId(101), workspaceId: WORKSPACE }),
        { headers: OWNER_HEADERS },
      );
      yield* runtime.control.drain;
      const view = yield* peal.WorkspaceConnections.get(WORKSPACE, { headers: OWNER_HEADERS });
      expect(view?.connections[accountId(101)]?.paused).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.effect("never publishes from a paused account, and says why on the post", () => {
    const { layer, published, runtime } = makeHarness();

    return Effect.gen(function* () {
      const auth = yield* AuthService;
      const store = yield* OperationalStore;
      const mailer = yield* Mailer;
      const peal = yield* PealApi.Client;
      yield* seedWorkspace(1);
      const headers = yield* auth.internalSystemHeaders("publish-test");
      const publish = (id: string) =>
        Effect.gen(function* () {
          const postId = PostId.make(id);
          const targetId = PostTargetId.make(`tgt_${id}`);
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: id,
              parts: [{ mediaIds: [], text: id }],
              postId,
              targets: [{ platform: "bluesky", socialAccountId: accountId(0), targetId }],
              workspaceId: WORKSPACE,
            }),
            { headers },
          );
          const payloadJson = yield* Schema.encodeEffect(PublishJobPayloadSchema)({
            postId,
            targets: [
              {
                media: [],
                platform: "bluesky",
                socialAccountId: accountId(0),
                targetId,
                text: id,
              },
            ],
            workspaceId: WORKSPACE,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: `pub_${id}`,
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson,
            runAtMs: 0,
            targetRef: id,
            workspaceId: WORKSPACE,
          });
          const summary = yield* runPostDispatchOnce();
          yield* runtime.control.drain;

          return summary;
        });

      yield* store.setTokenPaused(WORKSPACE, accountId(0), true);
      const whilePaused = yield* publish("post_paused");
      expect(whilePaused.publishedTargets).toBe(0);
      expect(whilePaused.failedTargets).toBe(1);
      expect(published).toStrictEqual([]);
      const emails = yield* mailer.getSentEmails;
      expect(emails.filter((sent) => sent.email.kind === "postPublishFailed")).toHaveLength(0);
      expect(PAUSED_ACCOUNT_REASON).toContain("Settings > Connections");

      yield* store.setTokenPaused(WORKSPACE, accountId(0), false);
      const afterResume = yield* publish("post_resumed");
      expect(afterResume.publishedTargets).toBe(1);
      expect(published).toStrictEqual(["post_resumed"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("collects no analytics for a paused account", () => {
    const { layer, runtime, synced } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedWorkspace(2);
      yield* runtime.control.drain;
      yield* store.setTokenPaused(WORKSPACE, accountId(0), true);
      yield* syncWorkspaceMetricsOnce({ workspaceId: WORKSPACE });
      expect(synced).toStrictEqual(["ext_1"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps an account paused when its login is refreshed or renewed", () => {
    const { layer } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedWorkspace(1);
      yield* store.setTokenPaused(WORKSPACE, accountId(0), true);
      const token = yield* store.getEncryptedToken(accountId(0));
      expect(token).not.toBeNull();
      if (token !== null) {
        yield* store.saveEncryptedToken({ ...token, accessTokenCiphertext: "new", paused: false });
      }
      const saved = yield* store.getEncryptedToken(accountId(0));
      expect(saved?.accessTokenCiphertext).toBe("new");
      expect(saved?.paused).toBe(true);
    }).pipe(Effect.provide(layer));
  });

  it.effect("only lets the workspace owner choose which accounts stay", () => {
    const { layer } = makeHarness();

    return Effect.gen(function* () {
      const auth = yield* AuthService;
      const store = yield* OperationalStore;
      const http = yield* PublicHttp;
      yield* seedWorkspace(2);
      for (const role of ["owner", "editor"] as const) {
        yield* auth.registerSession({
          role,
          secondFactor: true,
          token: `keep_${role}`,
          userId: UserId.make(`usr_keep_${role}`),
          workspaceId: WORKSPACE,
        });
      }
      const { dispose, handler } = HttpRouter.toWebHandler(
        BillingRoutes.pipe(
          Layer.provide(
            Layer.mergeAll(
              ServerConfigTest({ billingEnabled: true }),
              Layer.succeed(AuthService, auth),
              Layer.succeed(OperationalStore, store),
              Layer.succeed(PublicHttp, http),
            ),
          ),
        ),
      );
      const keep = (role: string, index: number) =>
        Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/billing/${WORKSPACE}/keep-accounts`, {
              body: JSON.stringify({ accountIds: [accountId(index)] }),
              headers: {
                authorization: `Bearer keep_${role}`,
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
      const allowed = yield* keep("owner", 1);
      expect(allowed.status).toBe(200);
      const refused = yield* keep("editor", 0);
      expect(refused.status).toBe(403);
      yield* Effect.promise(() => dispose());

      const tokens = yield* store.listWorkspaceTokens(WORKSPACE, "social");
      const chosen = tokens.filter((token) => token.keepOnDowngrade === true);
      expect(chosen.map((token) => token.accountRefId)).toStrictEqual([accountId(1)]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("does nothing on a self-hosted server, and reports a failed read", () =>
    Effect.gen(function* () {
      const selfHosted = makeHarness(false);
      const ignored = yield* Effect.gen(function* () {
        yield* seedWorkspace(5);
        yield* setTier("free");

        return yield* runAccountLimitsOnce;
      }).pipe(Effect.provide(selfHosted.layer));
      expect(ignored).toStrictEqual({ failed: 0, paused: 0, resumed: 0 });

      const broken = yield* Effect.gen(function* () {
        const store = yield* OperationalStore;

        return yield* runAccountLimitsOnce.pipe(
          Effect.provideService(OperationalStore, {
            ...store,
            listAccountAllowances: Effect.fail(
              new OperationalStoreError({ reason: "connection lost" }),
            ),
          }),
        );
      }).pipe(Effect.provide(makeHarness().layer));
      expect(broken.failed).toBe(1);
    }),
  );
});

describe("One Free workspace per owner", () => {
  it.effect("gives the Free allowance to the oldest Free workspace only", () => {
    const { layer } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      const join = (workspace: string, user: string) =>
        store.upsertMembership({
          email: `${user}@example.com`,
          mfaEnabled: false,
          name: user,
          role: "owner",
          userId: user,
          workspaceId: workspace,
        });
      const taken = (workspace: string) =>
        store
          .getWorkspaceBilling(workspace)
          .pipe(Effect.map((billing) => billing?.freeAllowanceTaken));
      const first = WorkspaceId.make("ws_first");
      const second = WorkspaceId.make("ws_second");
      const friend = WorkspaceId.make("ws_friend");
      yield* join(first, "usr_a");
      yield* join(friend, "usr_b");
      yield* join(second, "usr_a");
      for (const workspace of [first, second, friend]) {
        yield* setTier("free", workspace);
      }
      // A co-owner with a Free workspace of their own doesn't cost a workspace its allowance.
      yield* join(friend, "usr_a");

      const all = yield* Effect.all([taken(first), taken(second), taken(friend)], {
        concurrency: 1,
      });
      expect(all).toStrictEqual([false, true, false]);

      yield* setTier("pro", first);
      const afterUpgrade = yield* taken(second);
      expect(afterUpgrade).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "skips freeAllowanceTaken on paid and self-hosted hot lookups while keeping getWorkspaceBilling accurate for paid downgrades",
    () => {
      const { layer } = makeHarness();

      return Effect.gen(function* () {
        const store = yield* OperationalStore;
        const ownerId = "usr_gate_mem_owner";
        const join = (workspaceId: string) =>
          store.upsertMembership({
            email: "owner@example.com",
            mfaEnabled: false,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId,
          });
        const setBilling = (workspaceId: string, tier: PlanTier, billingEnabled: boolean) =>
          store.upsertWorkspaceBilling({
            billingEnabled,
            byoXAppConfigured: false,
            stripeCustomerId: null,
            stripeSubscriptionId: null,
            tier,
            workspaceId,
          });
        const addApiKey = (workspaceId: string, secretHash: string) =>
          store.saveApiKey({
            createdAtIso: "2026-12-25T00:00:00.000Z",
            id: `key_${workspaceId}`,
            lastUsedAtIso: null,
            name: "Test key",
            prefix: "peal_sk_syn",
            revoked: false,
            role: "owner",
            scopes: ["workspace:read"],
            secretHash,
            userId: ownerId,
            workspaceId,
          });
        const addSocialToken = (workspaceId: string) =>
          store.saveEncryptedToken({
            accessTokenCiphertext: "synthetic",
            accountKind: "social",
            accountRefId: `sa_${workspaceId}`,
            expiresAtMs: null,
            externalAccountId: `ext_${workspaceId}`,
            handle: "@northstar",
            loginCustomerId: null,
            platform: "bluesky",
            refreshTokenCiphertext: null,
            scopes: "",
            serviceUrl: null,
            workspaceId,
            xAnalyticsOptIn: false,
          });

        yield* join("ws_first");
        yield* setBilling("ws_first", "free", true);

        yield* join("ws_pro");
        yield* setBilling("ws_pro", "pro", true);
        yield* addApiKey("ws_pro", "hash_ws_pro");
        yield* addSocialToken("ws_pro");

        yield* join("ws_third_free");
        yield* setBilling("ws_third_free", "free", true);
        yield* addApiKey("ws_third_free", "hash_ws_third_free");
        yield* addSocialToken("ws_third_free");

        yield* join("ws_selfhosted");
        yield* setBilling("ws_selfhosted", "free", false);
        yield* addApiKey("ws_selfhosted", "hash_ws_selfhosted");
        yield* addSocialToken("ws_selfhosted");

        expect((yield* store.getWorkspaceBilling("ws_pro"))?.freeAllowanceTaken).toBe(true);
        expect((yield* store.getWorkspaceBilling("ws_third_free"))?.freeAllowanceTaken).toBe(true);
        expect((yield* store.getWorkspaceBilling("ws_selfhosted"))?.freeAllowanceTaken).toBe(false);

        expect(
          (yield* store.resolveMemberAuthContext(ownerId, "ws_pro"))?.billing?.freeAllowanceTaken,
        ).toBe(false);
        expect(
          (yield* store.resolveMemberAuthContext(ownerId, "ws_third_free"))?.billing
            ?.freeAllowanceTaken,
        ).toBe(true);
        expect(
          (yield* store.resolveMemberAuthContext(ownerId, "ws_selfhosted"))?.billing
            ?.freeAllowanceTaken,
        ).toBe(false);

        expect(
          (yield* store.resolveApiKeyAuthContext("hash_ws_pro"))?.billing?.freeAllowanceTaken,
        ).toBe(false);
        expect(
          (yield* store.resolveApiKeyAuthContext("hash_ws_third_free"))?.billing
            ?.freeAllowanceTaken,
        ).toBe(true);
        expect(
          (yield* store.resolveApiKeyAuthContext("hash_ws_selfhosted"))?.billing
            ?.freeAllowanceTaken,
        ).toBe(false);

        const allowances = yield* store.listAccountAllowances;
        expect(allowances.find((row) => row.workspaceId === "ws_pro")?.freeAllowanceTaken).toBe(
          false,
        );
        expect(
          allowances.find((row) => row.workspaceId === "ws_third_free")?.freeAllowanceTaken,
        ).toBe(true);
      }).pipe(Effect.provide(layer));
    },
  );
});

describe("Choosing which accounts to keep", () => {
  it("counts scheduled and recent posts, and ignores old ones", () => {
    const now = DateTime.makeUnsafe("2027-01-15T00:00:00.000Z");
    const post = (scheduledAt: string | null, account: string) => ({
      scheduledAt: scheduledAt === null ? null : DateTime.makeUnsafe(scheduledAt),
      targets: [{ socialAccountId: account }],
    });
    const activity = countAccountActivity(
      [
        post("2027-02-01T00:00:00.000Z", "a"),
        post("2027-01-10T00:00:00.000Z", "a"),
        post("2026-11-01T00:00:00.000Z", "b"),
        post(null, "b"),
      ],
      DateTime.toEpochMillis(now),
    );
    expect(activity.get("a")).toBe(2);
    expect(activity.get("b")).toBeUndefined();
  });

  it("fills empty places with the busiest accounts", () => {
    const token = (id: string, keepOnDowngrade = false) => ({
      accessTokenCiphertext: "",
      accountKind: "social" as const,
      accountRefId: id,
      expiresAtMs: null,
      externalAccountId: id,
      handle: id,
      keepOnDowngrade,
      loginCustomerId: null,
      platform: "bluesky",
      refreshTokenCiphertext: null,
      scopes: "",
      serviceUrl: null,
      workspaceId: "ws",
      xAnalyticsOptIn: false,
    });
    const extras = accountsOverLimit(
      [token("quiet"), token("chosen", true), token("busy"), token("busiest")],
      2,
      new Map([
        ["busy", 2],
        ["busiest", 5],
      ]),
    );
    expect(extras.map((account) => account.accountRefId)).toStrictEqual(["busy", "quiet"]);
  });
});
