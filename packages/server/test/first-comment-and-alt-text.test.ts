import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  SchedulePost,
  StartPostPublishing,
} from "@peal/domain";
import {
  MediaAssetId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import type {
  PublishPostInput,
  SocialMediaAttachment,
  SocialPlatformAdapter,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory, sha256Hex } from "../src/db/OperationalStore.ts";
import { makeMemoryPlatformStore, PlatformStore } from "../src/db/PlatformStore.ts";
import { resolveSocialOAuthScopes } from "../src/http/oauth/descriptors.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import {
  computePublishFingerprint,
  PublishDispatcherLive,
  runPostDispatchOnce,
} from "../src/workers/PostDispatchWorker.ts";
import { workerOpFailuresTotal } from "../src/workers/WorkerMetrics.ts";

const YOUTUBE_API_HOSTS = new Set(["youtube.googleapis.com", "www.googleapis.com"]);

interface CapturedPublishCall {
  readonly firstComment?: string;
  readonly media: readonly SocialMediaAttachment[];
  readonly platform: SocialPlatform;
  readonly text: string;
  readonly threadParts?: readonly string[];
}

const makeHarness = (options?: {
  readonly warningsByPlatform?: Readonly<Partial<Record<SocialPlatform, readonly string[]>>>;
}) => {
  const calls: CapturedPublishCall[] = [];
  const runtime = makePealRuntimeInMemory();

  const adapterFor = (platform: SocialPlatform): SocialPlatformAdapter => ({
    fetchNativePosts: () => Effect.succeed([]),
    platform,
    publish: (input: PublishPostInput) => {
      calls.push({
        ...(input.firstComment !== undefined ? { firstComment: input.firstComment } : {}),
        media: [...input.media],
        platform,
        text: input.text,
        ...(input.threadParts !== undefined ? { threadParts: [...input.threadParts] } : {}),
      });

      return Effect.succeed({
        externalPostId: `ext_${platform}_${String(calls.length)}`,
        liveVerified: true,
        mode: "direct" as const,
        permalink: `https://${platform}.example/post/${String(calls.length)}`,
        platform,
        threadIds: [`ext_${platform}_${String(calls.length)}`],
        warnings: [...(options?.warningsByPlatform?.[platform] ?? [])],
      });
    },
    verifyLive: (_credentials, externalPostId) =>
      Effect.succeed({
        externalPostId,
        platform,
        publiclyVisible: true,
        verified: true,
      }),
  });

  const registryLayer = Layer.succeed(SocialAdapterRegistry, {
    all: [],
    get: adapterFor,
  });

  const core = Layer.mergeAll(
    PublicHttpFake(() => ({ body: "{}", status: 200 })),
    AuthServiceMemory,
    OperationalStoreMemory,
    Layer.effect(PlatformStore, makeMemoryPlatformStore),
    MediaStorageMemory,
    MailerMemory,
    PostHogServiceMemory,
    registryLayer,
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
    }),
  );

  const infra = Layer.mergeAll(core, TokenVaultLive.pipe(Layer.provide(core)));
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  const fullLayer = Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals)));

  return { calls, fullLayer, runtime };
};

const seedWorkspaceAccounts = (input: {
  readonly platforms: readonly SocialPlatform[];
  readonly scopesByPlatform?: Readonly<Partial<Record<SocialPlatform, string>>>;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;

    const wsId = WorkspaceId.make(input.workspaceId);
    const ownerId = UserId.make(`usr_${input.workspaceId}`);
    const personToken = `tok_person_${input.workspaceId}`;
    const ownerToken = `tok_owner_${input.workspaceId}`;

    yield* auth.registerSession({
      email: "owner@peal.example",
      secondFactor: true,
      token: personToken,
      userId: ownerId,
    });
    yield* auth.registerSession({
      email: "owner@peal.example",
      role: "owner",
      secondFactor: true,
      token: ownerToken,
      userId: ownerId,
      workspaceId: wsId,
    });

    const personHeaders = Headers.fromInput({ authorization: `Bearer ${personToken}` });
    const ownerHeaders = Headers.fromInput({ authorization: `Bearer ${ownerToken}` });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: `Workspace ${input.workspaceId}`,
        ownerId,
        slug: input.workspaceId.replaceAll("_", "-"),
        timeZone: TimeZone.make("UTC"),
        workspaceId: wsId,
      }),
      { headers: personHeaders },
    );

    const accountByPlatform = new Map<SocialPlatform, SocialAccountId>();
    for (const platform of input.platforms) {
      const socialAccountId = SocialAccountId.make(`sa_${platform}_${input.workspaceId}`);
      accountByPlatform.set(platform, socialAccountId);
      yield* peal.ConnectSocialAccount(
        new ConnectSocialAccount({
          displayName: `${platform} account`,
          externalAccountId: `ext_${platform}`,
          handle: `@${platform}_acct`,
          loginKind: null,
          platform,
          socialAccountId,
          tokenExpiresAt: null,
          vaultRef: `vault:${input.workspaceId}:${socialAccountId}`,
          workspaceId: wsId,
        }),
        { headers: ownerHeaders },
      );
      yield* vault.storeSocialCredential({
        accountRefId: socialAccountId,
        credentials: {
          accessToken: Redacted.make(`tok_${platform}_synthetic`),
          externalAccountId: `ext_${platform}`,
          handle: `@${platform}_acct`,
        },
        expiresAtMs: null,
        platform,
        refreshToken: null,
        scopes:
          input.scopesByPlatform?.[platform] ??
          resolveSocialOAuthScopes(platform, null, { youtubeFirstCommentEnabled: true }),
        workspaceId: wsId,
        xAnalyticsOptIn: false,
      });
    }

    const accountOf = (platform: SocialPlatform): SocialAccountId =>
      accountByPlatform.get(platform) ??
      SocialAccountId.make(`sa_${platform}_${input.workspaceId}`);

    return { accountOf, ownerHeaders, wsId };
  });

const waitForPendingJob = (runtime: ReturnType<typeof makePealRuntimeInMemory>, jobId: string) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    yield* runtime.control.drain;
    let job = yield* store.getJob(jobId);
    for (
      let attempt = 0;
      attempt < 50 && (job === null || job.status !== "pending");
      attempt += 1
    ) {
      yield* TestClock.adjust("5 millis");
      yield* runtime.control.drain;
      job = yield* store.getJob(jobId);
    }

    return job;
  });

describe("PostDispatchWorker firstComment, altTextByMediaId, comment follow-up fallback, and adapter warnings", () => {
  it.effect(
    "delivers explicit target.firstComment and per-media altTextByMediaId to adapters, including X overrideParts",
    () => {
      const harness = makeHarness();

      return Effect.gen(function* () {
        yield* TestClock.adjust(Duration.hours(24));
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
          platforms: ["linkedin", "x", "instagram"],
          workspaceId: "ws_fc_explicit",
        });

        const mediaRoot = MediaAssetId.make("med_root_1");
        const mediaSecond = MediaAssetId.make("med_root_2");

        yield* store.saveMediaAsset({
          byteSize: 120_000,
          contentType: "image/jpeg",
          createdAtIso: "2026-12-20T00:00:00Z",
          fileName: "hero.jpg",
          mediaAssetId: mediaRoot,
          objectKey: `workspaces/${wsId}/media/${mediaRoot}/hero.jpg`,
          publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${mediaRoot}/hero.jpg`,
          workspaceId: wsId,
        });
        yield* store.saveMediaAsset({
          byteSize: 95_000,
          contentType: "image/jpeg",
          createdAtIso: "2026-12-20T00:00:00Z",
          fileName: "chart.jpg",
          mediaAssetId: mediaSecond,
          objectKey: `workspaces/${wsId}/media/${mediaSecond}/chart.jpg`,
          publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${mediaSecond}/chart.jpg`,
          workspaceId: wsId,
        });

        const postId = PostId.make("post_fc_explicit_1");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_fc_explicit_1",
            parts: [
              {
                altTextByMediaId: {
                  [mediaRoot]: "  Hero lidar enclosure in daylight  ",
                  [mediaSecond]: "   ",
                },
                mediaIds: [mediaRoot, mediaSecond],
                text: "Main cross-platform launch post",
              },
            ],
            postId,
            targets: [
              {
                firstComment: "  Read the full Q4 benchmark: https://peal.example/q4  ",
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_li_1"),
              },
              {
                firstComment: "Instagram first comment",
                options: { format: "feed", platform: "instagram" },
                platform: "instagram",
                socialAccountId: accountOf("instagram"),
                targetId: PostTargetId.make("tgt_ig_1"),
              },
              {
                overrideParts: [
                  {
                    altTextByMediaId: {
                      [mediaRoot]: "Concise X alt text",
                    },
                    mediaIds: [mediaRoot],
                    text: "Short X hook",
                  },
                  {
                    mediaIds: [],
                    text: "X thread reply 2/2",
                  },
                ],
                platform: "x",
                socialAccountId: accountOf("x"),
                targetId: PostTargetId.make("tgt_x_1"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        const now = yield* DateTime.now;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            revision: 0,
            scheduledAt: now,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(wsId, postId).id);
        yield* TestClock.adjust("1 minute");

        const warningMetric = Metric.withAttributes(workerOpFailuresTotal, {
          operation: "adapter_publish_warning",
          worker: "post-dispatch",
        });
        const beforeCleanWarnings = (yield* Metric.value(warningMetric)).count;

        const summary = yield* runPostDispatchOnce(10);
        expect(summary.publishedTargets).toBe(3);
        expect((yield* Metric.value(warningMetric)).count).toBe(beforeCleanWarnings);

        const liCall = harness.calls.find((call) => call.platform === "linkedin");
        expect(liCall?.text).toBe("Main cross-platform launch post");
        expect(liCall?.firstComment).toBe("Read the full Q4 benchmark: https://peal.example/q4");
        expect(liCall?.threadParts).toBeUndefined();
        // Part-2 media must NOT be flattened onto part 0; blank altText must be omitted.
        expect(liCall?.media.map((media) => ({ altText: media.altText, url: media.url }))).toEqual([
          {
            altText: "Hero lidar enclosure in daylight",
            url: `https://cdn.peal.example/workspaces/${wsId}/media/${mediaRoot}/hero.jpg`,
          },
          {
            altText: undefined,
            url: `https://cdn.peal.example/workspaces/${wsId}/media/${mediaSecond}/chart.jpg`,
          },
        ]);

        const igCall = harness.calls.find((call) => call.platform === "instagram");
        expect(igCall?.firstComment).toBe("Instagram first comment");
        expect(igCall?.threadParts).toBeUndefined();

        const xCall = harness.calls.find((call) => call.platform === "x");
        expect(xCall?.text).toBe("Short X hook");
        expect(xCall?.firstComment).toBeUndefined();
        expect(xCall?.threadParts).toEqual(["X thread reply 2/2"]);
        expect(xCall?.media.map((media) => ({ altText: media.altText, url: media.url }))).toEqual([
          {
            altText: "Concise X alt text",
            url: `https://cdn.peal.example/workspaces/${wsId}/media/${mediaRoot}/hero.jpg`,
          },
        ]);
      }).pipe(Effect.provide(harness.fullLayer));
    },
  );

  it.effect(
    "maps part 2 to firstComment for comment-based platforms (a5 D8) while keeping threadParts for thread-based networks",
    () => {
      const harness = makeHarness();

      return Effect.gen(function* () {
        yield* TestClock.adjust(Duration.hours(24));
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
          platforms: ["linkedin", "instagram", "facebook", "youtube", "x", "bluesky", "threads"],
          workspaceId: "ws_comment_fallback",
        });

        const sharedVideoId = MediaAssetId.make("med_cf_video");
        yield* store.saveMediaAsset({
          byteSize: 100_000,
          contentType: "video/mp4",
          createdAtIso: "2026-12-20T00:00:00Z",
          fileName: "launch.mp4",
          mediaAssetId: sharedVideoId,
          objectKey: `workspaces/${wsId}/media/${sharedVideoId}/launch.mp4`,
          publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${sharedVideoId}/launch.mp4`,
          workspaceId: wsId,
        });

        const postId = PostId.make("post_comment_fallback_1");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_comment_fallback_1",
            parts: [
              { mediaIds: [sharedVideoId], text: "Main announcement" },
              { mediaIds: [], text: "Link in first comment / follow-up" },
            ],
            postId,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_cf_li"),
              },
              {
                options: { format: "feed", platform: "instagram" },
                platform: "instagram",
                socialAccountId: accountOf("instagram"),
                targetId: PostTargetId.make("tgt_cf_ig"),
              },
              {
                platform: "facebook",
                socialAccountId: accountOf("facebook"),
                targetId: PostTargetId.make("tgt_cf_fb"),
              },
              {
                platform: "youtube",
                socialAccountId: accountOf("youtube"),
                targetId: PostTargetId.make("tgt_cf_yt"),
              },
              {
                platform: "x",
                socialAccountId: accountOf("x"),
                targetId: PostTargetId.make("tgt_cf_x"),
              },
              {
                platform: "bluesky",
                socialAccountId: accountOf("bluesky"),
                targetId: PostTargetId.make("tgt_cf_bsky"),
              },
              {
                platform: "threads",
                socialAccountId: accountOf("threads"),
                targetId: PostTargetId.make("tgt_cf_threads"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        const now = yield* DateTime.now;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            revision: 0,
            scheduledAt: now,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(wsId, postId).id);
        yield* TestClock.adjust("1 minute");

        const summary = yield* runPostDispatchOnce(10);
        expect(summary.publishedTargets).toBe(7);

        for (const commentPlatform of ["linkedin", "instagram", "facebook"] as const) {
          const call = harness.calls.find((candidate) => candidate.platform === commentPlatform);
          expect(call?.firstComment).toBe("Link in first comment / follow-up");
          expect(call?.threadParts).toBeUndefined();
        }

        // YouTube MUST NOT silently turn part 2 of a multi-part post into a first comment
        const ytFallbackCall = harness.calls.find((call) => call.platform === "youtube");
        expect(ytFallbackCall?.firstComment).toBeUndefined();
        expect(ytFallbackCall?.threadParts).toBeUndefined();

        for (const threadPlatform of ["x", "bluesky", "threads"] as const) {
          const call = harness.calls.find((candidate) => candidate.platform === threadPlatform);
          expect(call?.firstComment).toBeUndefined();
          expect(call?.threadParts).toEqual(["Link in first comment / follow-up"]);
        }

        // Blank explicit firstComment falls back to part 2; blank part 2 omits firstComment.
        const blankExplicitPostId = PostId.make("post_blank_explicit_fc");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_blank_explicit_fc",
            parts: [
              { mediaIds: [], text: "Blank explicit firstComment body" },
              { mediaIds: [], text: "Fallback from part 2" },
            ],
            postId: blankExplicitPostId,
            targets: [
              {
                firstComment: "   ",
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_blank_exp_li"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        const blankPart2PostId = PostId.make("post_blank_part2_fc");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_blank_part2_fc",
            parts: [
              { mediaIds: [], text: "Blank part 2 body" },
              { mediaIds: [], text: "   " },
            ],
            postId: blankPart2PostId,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_blank_p2_li"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        const later = yield* DateTime.now;
        for (const id of [blankExplicitPostId, blankPart2PostId]) {
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: id,
              revision: 0,
              scheduledAt: later,
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* waitForPendingJob(harness.runtime, publishJobId(wsId, id).id);
        }
        yield* TestClock.adjust("1 minute");

        const secondSummary = yield* runPostDispatchOnce(10);
        expect(secondSummary.publishedTargets).toBe(2);
        expect(
          harness.calls.find((call) => call.text === "Blank explicit firstComment body")
            ?.firstComment,
        ).toBe("Fallback from part 2");
        expect(
          harness.calls.find((call) => call.text === "Blank part 2 body")?.firstComment,
        ).toBeUndefined();
      }).pipe(Effect.provide(harness.fullLayer));
    },
  );

  it.effect(
    "records structured warning telemetry when an adapter succeeds with warnings and differentiates firstComment in publish fingerprints",
    () => {
      const harness = makeHarness({
        warningsByPlatform: {
          linkedin: ["Post published to LinkedIn, but optional first comment failed: 403"],
        },
      });

      return Effect.gen(function* () {
        yield* TestClock.adjust(Duration.hours(24));
        const peal = yield* PealApi.Client;
        const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
          platforms: ["linkedin"],
          workspaceId: "ws_adapter_warnings",
        });

        const baseFp = yield* computePublishFingerprint({
          mediaUrls: [],
          platform: "linkedin",
          socialAccountId: "sa_1",
          text: "Same body",
          workspaceId: wsId,
        });
        const blankCommentFp = yield* computePublishFingerprint({
          firstComment: "   ",
          mediaUrls: [],
          platform: "linkedin",
          socialAccountId: "sa_1",
          text: "Same body",
          workspaceId: wsId,
        });
        const commentAFp = yield* computePublishFingerprint({
          firstComment: "First comment A",
          mediaUrls: [],
          platform: "linkedin",
          socialAccountId: "sa_1",
          text: "Same body",
          workspaceId: wsId,
        });
        const commentBFp = yield* computePublishFingerprint({
          firstComment: "First comment B",
          mediaUrls: [],
          platform: "linkedin",
          socialAccountId: "sa_1",
          text: "Same body",
          workspaceId: wsId,
        });
        const expectedLegacyFp = yield* sha256Hex(
          JSON.stringify({
            m: [],
            p: "linkedin",
            s: "sa_1",
            t: "Same body",
            w: wsId,
          }),
        );
        expect(baseFp).toBe(expectedLegacyFp);
        expect(blankCommentFp).toBe(baseFp);
        expect(commentAFp).not.toBe(baseFp);
        expect(commentAFp).not.toBe(commentBFp);

        const warningMetric = Metric.withAttributes(workerOpFailuresTotal, {
          operation: "adapter_publish_warning",
          worker: "post-dispatch",
        });
        const beforeCount = (yield* Metric.value(warningMetric)).count;

        const postId = PostId.make("post_warn_1");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_warn_1",
            parts: [{ mediaIds: [], text: "Warning test post" }],
            postId,
            targets: [
              {
                firstComment: "Optional comment that warns",
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_warn_1"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        const nowMs = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            revision: 0,
            scheduledAt: DateTime.makeUnsafe(nowMs),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(wsId, postId).id);
        yield* TestClock.adjust("1 minute");

        const summary = yield* runPostDispatchOnce(10);
        expect(summary.publishedTargets).toBe(1);
        const afterCount = (yield* Metric.value(warningMetric)).count;
        expect(afterCount).toBe(beforeCount + 1);

        yield* harness.runtime.control.drain;
        const warnedPostsView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        expect(warnedPostsView?.posts[postId]?.status).toBe("published");
        expect(warnedPostsView?.posts[postId]?.targets?.[0]?.warnings).toEqual([
          "Post published to LinkedIn, but optional first comment failed: 403",
        ]);
        const sentWarningEmails = yield* (yield* Mailer).getSentEmails;
        expect(
          sentWarningEmails.some(
            ({ email }) =>
              email.kind === "postPublishWarnings" &&
              email.targets.some((target) =>
                target.warnings.includes(
                  "Post published to LinkedIn, but optional first comment failed: 403",
                ),
              ),
          ),
        ).toBe(true);

        // Two posts with identical body but different firstComment must NOT collide in 23h dedupe.
        const secondPostId = PostId.make("post_warn_2");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_warn_2",
            parts: [{ mediaIds: [], text: "Warning test post" }],
            postId: secondPostId,
            targets: [
              {
                firstComment: "Different second first comment",
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_warn_2"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        const t2 = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: secondPostId,
            revision: 0,
            scheduledAt: DateTime.makeUnsafe(t2),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(wsId, secondPostId).id);
        yield* TestClock.adjust("1 minute");

        const dedupeCheckSummary = yield* runPostDispatchOnce(10);
        expect(dedupeCheckSummary.publishedTargets).toBe(1);
        expect(dedupeCheckSummary.deduplicatedTargets).toBe(0);

        // Expired final-attempt settlement must match the fingerprint including firstComment and primary media.
        const store = yield* OperationalStore;
        const expMediaId = MediaAssetId.make("med_exp_1");
        yield* store.saveMediaAsset({
          byteSize: 10_000,
          contentType: "image/jpeg",
          createdAtIso: "2026-12-20T00:00:00Z",
          fileName: "exp.jpg",
          mediaAssetId: expMediaId,
          objectKey: `workspaces/${wsId}/media/${expMediaId}/exp.jpg`,
          publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${expMediaId}/exp.jpg`,
          workspaceId: wsId,
        });
        const expPostId = PostId.make("post_exp_fc_1");
        const expTargetId = PostTargetId.make("tgt_exp_fc_1");
        const liAcc = accountOf("linkedin");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_exp_fc_1",
            parts: [{ mediaIds: [expMediaId], text: "Expired lease post" }],
            postId: expPostId,
            targets: [
              {
                firstComment: "Expired lease first comment",
                platform: "linkedin",
                socialAccountId: liAcc,
                targetId: expTargetId,
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        const t3 = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: expPostId,
            revision: 0,
            scheduledAt: DateTime.makeUnsafe(t3),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(wsId, expPostId).id);
        yield* peal.StartPostPublishing(
          new StartPostPublishing({ postId: expPostId, workspaceId: wsId }),
          { headers: ownerHeaders },
        );
        yield* harness.runtime.control.drain;

        const expFp = yield* computePublishFingerprint({
          firstComment: "Expired lease first comment",
          mediaUrls: [`https://cdn.peal.example/workspaces/${wsId}/media/${expMediaId}/exp.jpg`],
          platform: "linkedin",
          socialAccountId: liAcc,
          text: "Expired lease post",
          workspaceId: wsId,
        });
        yield* store.checkAndRecordFingerprint({
          fingerprint: expFp,
          postId: expPostId,
          targetId: expTargetId,
          ttlMs: 86_400_000,
          workspaceId: wsId,
        });
        yield* store.confirmPublishFingerprint({
          workspaceId: wsId,
          accountRefId: liAcc,
          fingerprint: expFp,
        });

        // Drive the job to its final attempt and expire its lease so settleExpiredFinalAttemptJobs runs.
        const jobId = publishJobId(wsId, expPostId).id;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          yield* TestClock.adjust("1 minute");
          yield* store.claimDueJobs("publishPost", { limit: 10 });
          if (attempt < 3) {
            const nowAfterClaim = yield* Clock.currentTimeMillis;
            yield* store.failJob({
              workspaceId: wsId,
              jobId,
              reason: "transient",
              retryAtMs: nowAfterClaim,
              expectedAttempts: attempt,
            });
          }
        }
        yield* TestClock.adjust(Duration.minutes(10));

        yield* runPostDispatchOnce(10);
        yield* harness.runtime.control.drain;
        const settledView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        expect(settledView?.posts[expPostId]?.status).toBe("published");
      }).pipe(Effect.provide(harness.fullLayer));
    },
  );

  it.effect(
    "delivers explicit YouTube firstComment when youtube.force-ssl is granted, and publishes without firstComment with warning on legacy Facebook/YouTube tokens",
    () => {
      const harness = makeHarness();
      const warningMessages: string[] = [];
      const captureLogger = Logger.make<unknown, void>(({ logLevel, message }) => {
        if (logLevel === "Warn") {
          const rendered = Array.isArray(message) ? message.map(String).join(" ") : String(message);
          warningMessages.push(rendered);
        }
      });

      return Effect.gen(function* () {
        yield* TestClock.adjust(Duration.hours(24));
        const peal = yield* PealApi.Client;

        // 1. Account with explicit YouTube firstComment and youtube.force-ssl scope delivers it
        const store = yield* OperationalStore;
        const ytGranted = yield* seedWorkspaceAccounts({
          platforms: ["youtube"],
          workspaceId: "ws_yt_fc_granted",
        });

        const ytGrantedVideoId = MediaAssetId.make("med_yt_fc_granted_vid");
        yield* store.saveMediaAsset({
          byteSize: 100_000,
          contentType: "video/mp4",
          createdAtIso: "2026-12-20T00:00:00Z",
          fileName: "demo.mp4",
          mediaAssetId: ytGrantedVideoId,
          objectKey: `workspaces/${ytGranted.wsId}/media/${ytGrantedVideoId}/demo.mp4`,
          publicUrl: `https://cdn.peal.example/workspaces/${ytGranted.wsId}/media/${ytGrantedVideoId}/demo.mp4`,
          workspaceId: ytGranted.wsId,
        });

        const grantedPostId = PostId.make("post_yt_fc_granted");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_yt_fc_granted",
            parts: [{ mediaIds: [ytGrantedVideoId], text: "YouTube demo video" }],
            postId: grantedPostId,
            targets: [
              {
                firstComment: "  Chapters: 00:00 Intro, 01:20 Walkthrough  ",
                platform: "youtube",
                socialAccountId: ytGranted.accountOf("youtube"),
                targetId: PostTargetId.make("tgt_yt_fc_granted"),
              },
            ],
            workspaceId: ytGranted.wsId,
          }),
          { headers: ytGranted.ownerHeaders },
        );

        const now1 = yield* DateTime.now;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: grantedPostId,
            revision: 0,
            scheduledAt: now1,
            timeZone: TimeZone.make("UTC"),
            workspaceId: ytGranted.wsId,
          }),
          { headers: ytGranted.ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(ytGranted.wsId, grantedPostId).id);
        yield* TestClock.adjust("1 minute");

        const missingScopeMetric = Metric.withAttributes(workerOpFailuresTotal, {
          operation: "first_comment_scope_missing",
          worker: "post-dispatch",
        });
        const beforeMissingScopeCount = (yield* Metric.value(missingScopeMetric)).count;

        const grantedSummary = yield* runPostDispatchOnce(10);
        expect(grantedSummary.publishedTargets).toBe(1);
        expect((yield* Metric.value(missingScopeMetric)).count).toBe(beforeMissingScopeCount);

        const ytGrantedCall = harness.calls.find(
          (call) => call.platform === "youtube" && call.text === "YouTube demo video",
        );
        expect(ytGrantedCall?.firstComment).toBe("Chapters: 00:00 Intro, 01:20 Walkthrough");

        // 2. Legacy Facebook and YouTube accounts without first-comment scopes still publish the main post,
        // omit firstComment, and record the reconnect warning metric.
        const legacy = yield* seedWorkspaceAccounts({
          platforms: ["facebook", "youtube"],
          scopesByPlatform: {
            facebook: "pages_show_list,pages_read_engagement,pages_manage_posts",
            youtube:
              "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
          },
          workspaceId: "ws_fc_legacy_scopes",
        });

        const legacyVideoId = MediaAssetId.make("med_fc_legacy_vid");
        yield* store.saveMediaAsset({
          byteSize: 100_000,
          contentType: "video/mp4",
          createdAtIso: "2026-12-20T00:00:00Z",
          fileName: "legacy.mp4",
          mediaAssetId: legacyVideoId,
          objectKey: `workspaces/${legacy.wsId}/media/${legacyVideoId}/legacy.mp4`,
          publicUrl: `https://cdn.peal.example/workspaces/${legacy.wsId}/media/${legacyVideoId}/legacy.mp4`,
          workspaceId: legacy.wsId,
        });

        const legacyPostId = PostId.make("post_fc_legacy_1");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_fc_legacy_1",
            parts: [{ mediaIds: [legacyVideoId], text: "Legacy scope post body" }],
            postId: legacyPostId,
            targets: [
              {
                firstComment: "Facebook comment needing reconnect",
                platform: "facebook",
                socialAccountId: legacy.accountOf("facebook"),
                targetId: PostTargetId.make("tgt_legacy_fb"),
              },
              {
                firstComment: "YouTube comment needing reconnect",
                platform: "youtube",
                socialAccountId: legacy.accountOf("youtube"),
                targetId: PostTargetId.make("tgt_legacy_yt"),
              },
            ],
            workspaceId: legacy.wsId,
          }),
          { headers: legacy.ownerHeaders },
        );

        const now2 = yield* DateTime.now;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: legacyPostId,
            revision: 0,
            scheduledAt: now2,
            timeZone: TimeZone.make("UTC"),
            workspaceId: legacy.wsId,
          }),
          { headers: legacy.ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(legacy.wsId, legacyPostId).id);
        yield* TestClock.adjust("1 minute");

        const legacySummary = yield* runPostDispatchOnce(10);
        expect(legacySummary.publishedTargets).toBe(2);
        expect((yield* Metric.value(missingScopeMetric)).count).toBe(beforeMissingScopeCount + 2);
        const reconnectWarnings = warningMessages.filter((msg) =>
          msg.includes(
            "First comment not posted. Reconnect this account to allow Peal to post comments.",
          ),
        );
        expect(reconnectWarnings).toHaveLength(2);

        const legacyFbCall = harness.calls.find(
          (call) => call.platform === "facebook" && call.text === "Legacy scope post body",
        );
        const legacyYtCall = harness.calls.find(
          (call) => call.platform === "youtube" && call.text === "Legacy scope post body",
        );
        expect(legacyFbCall?.firstComment).toBeUndefined();
        expect(legacyYtCall?.firstComment).toBeUndefined();

        // Missing first-comment scope warnings MUST surface on WorkspacePosts targets (never silent green!)
        yield* harness.runtime.control.drain;
        const legacyPostsView = yield* peal.WorkspacePosts.get(legacy.wsId, {
          headers: legacy.ownerHeaders,
        });
        expect(legacyPostsView?.posts[legacyPostId]?.status).toBe("published");
        for (const target of legacyPostsView?.posts[legacyPostId]?.targets ?? []) {
          expect(target.warnings).toEqual([
            "First comment not posted. Reconnect this account to allow Peal to post comments.",
          ]);
        }
      }).pipe(
        Effect.provide([
          harness.fullLayer,
          Logger.layer([captureLogger], { mergeWithExisting: false }),
        ]),
      );
    },
  );

  it.effect(
    "publishes a YouTube video end-to-end with zero commentThreads requests when YOUTUBE_FIRST_COMMENT_ENABLED is off",
    () => {
      const outboundUrls: string[] = [];
      const fakeHttp = PublicHttpFake((outboundReq) => {
        outboundUrls.push(outboundReq.url);
        const parsed = new URL(outboundReq.url);
        if (parsed.hostname === "cdn.peal.example") {
          return {
            body: "synthetic-mp4-bytes",
            headers: { "content-type": "video/mp4" },
            status: 200,
          };
        }
        if (
          YOUTUBE_API_HOSTS.has(parsed.hostname) &&
          parsed.pathname.includes("videos") &&
          outboundReq.method === "POST"
        ) {
          return {
            body: "",
            headers: {
              location:
                "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=yt_gate_off_sess",
            },
            status: 200,
          };
        }
        if (
          YOUTUBE_API_HOSTS.has(parsed.hostname) &&
          parsed.searchParams.get("upload_id") === "yt_gate_off_sess" &&
          outboundReq.method === "PUT"
        ) {
          return {
            body: JSON.stringify({ id: "yt_vid_gate_off_1" }),
            status: 200,
          };
        }
        if (
          YOUTUBE_API_HOSTS.has(parsed.hostname) &&
          parsed.pathname.includes("videos") &&
          outboundReq.method === "GET"
        ) {
          return {
            body: JSON.stringify({
              items: [
                {
                  id: "yt_vid_gate_off_1",
                  status: { privacyStatus: "public", uploadStatus: "processed" },
                },
              ],
            }),
            status: 200,
          };
        }

        return { body: "{}", status: 404 };
      });

      const runtime = makePealRuntimeInMemory();
      const core = Layer.mergeAll(
        AuthServiceMemory,
        OperationalStoreMemory,
        Layer.effect(PlatformStore, makeMemoryPlatformStore),
        MediaStorageMemory,
        MailerMemory,
        PostHogServiceMemory,
        fakeHttp,
        SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
        ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          youtubeFirstCommentEnabled: false,
        }),
      );
      const infra = Layer.mergeAll(core, TokenVaultLive.pipe(Layer.provide(core)));
      const externals = Layer.mergeAll(
        SessionLive,
        ErasureNotifierLive,
        ReconnectAlertsLive,
        makePaymentProviderMemory().layer,
        PublishDispatcherLive,
        makeAdExecutorMemory().layer,
      ).pipe(Layer.provide(infra));
      const fullLayer = Layer.mergeAll(
        infra,
        externals,
        runtime.layer.pipe(Layer.provide(externals)),
      );

      return Effect.gen(function* () {
        yield* TestClock.adjust(Duration.hours(24));
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;

        const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
          platforms: ["youtube"],
          scopesByPlatform: {
            youtube: resolveSocialOAuthScopes("youtube", null, {
              youtubeFirstCommentEnabled: false,
            }),
          },
          workspaceId: "ws_yt_e2e_flag_off",
        });

        const videoAssetId = MediaAssetId.make("med_yt_e2e_1");
        yield* store.saveMediaAsset({
          byteSize: 19,
          contentType: "video/mp4",
          createdAtIso: "2026-12-22T00:00:00Z",
          fileName: "yt-launch.mp4",
          mediaAssetId: videoAssetId,
          objectKey: `workspaces/${wsId}/media/${videoAssetId}/yt-launch.mp4`,
          publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${videoAssetId}/yt-launch.mp4`,
          workspaceId: wsId,
        });

        const postId = PostId.make("post_yt_e2e_flag_off");
        const targetId = PostTargetId.make("tgt_yt_e2e_flag_off");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_yt_e2e_flag_off",
            parts: [{ mediaIds: [videoAssetId], text: "YouTube launch video" }],
            postId,
            targets: [
              {
                firstComment: "Chapters: 00:00 Intro",
                platform: "youtube",
                socialAccountId: accountOf("youtube"),
                targetId,
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        const now = yield* DateTime.now;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            revision: 0,
            scheduledAt: now,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(runtime, publishJobId(wsId, postId).id);
        yield* TestClock.adjust("1 minute");

        const summary = yield* runPostDispatchOnce(10);
        yield* runtime.control.drain;

        expect(summary.publishedTargets).toBe(1);
        expect(outboundUrls.some((url) => url.includes("/upload/youtube/v3/videos"))).toBe(true);
        expect(outboundUrls.some((url) => url.includes("commentThreads"))).toBe(false);

        const postsView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        expect(postsView?.posts[postId]?.status).toBe("published");
        expect(postsView?.posts[postId]?.targets?.[0]?.status).toBe("published");
      }).pipe(Effect.provide(fullLayer));
    },
  );
});
