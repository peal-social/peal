import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import {
  adsCreativesListStagedChanges,
  adsGetPostInsights,
  adsListAccounts,
  adsListAlerts,
  adsListBoosts,
  adsListNetworks,
  analyticsContentDecay,
  analyticsDailyMetrics,
  analyticsDashboard,
  analyticsDelta,
  analyticsExternalPosts,
  analyticsFollowerStats,
  analyticsPostingFrequency,
  analyticsPosts,
  analyticsSyncExternalPosts,
  broadcastsList,
  commentsList,
  connectPlatforms,
  connectSecret,
  contactsList,
  createPeal,
  customFieldsList,
  feedsCreate,
  feedsDelete,
  feedsItems,
  feedsList,
  feedsMove,
  feedsPause,
  feedsPreview,
  feedsResume,
  feedsUpdate,
  inboxAnalyticsVolume,
  labelsList,
  lookupsCreatePinterestBoard,
  lookupsCreateYouTubePlaylist,
  mentionsList,
  messagesList,
  messagesUnreadCount,
  oauthAppsCreate,
  oauthAppsList,
  oauthAppsRemove,
  postsBulkImport,
  postsCopy,
  postsCreate,
  postsEdit,
  postsGet,
  postsList,
  postsPinTarget,
  postsRetry,
  postsSetCommentsEnabled,
  postsUnpinTarget,
  postsUpdateTargetMetadata,
  queuesCreate,
  queuesNextSlot,
  queuesPreview,
  queuesReshuffle,
  recyclingCreate,
  recyclingList,
  recyclingPause,
  recyclingResume,
  recyclingStop,
  reviewsList,
  socialAccountsHealth,
  socialAccountsHealthSummary,
  socialAccountsListPosts,
  validateMedia,
  validatePost,
  validatePostLength,
  workspaceGet,
} from "@peal-social/sdk";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// The TypeScript SDK, generated from the contract's document, calling a
// server listening on a local port, as a customer's script would.

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
        }),
      ),
    ),
  );
};

describe("the TypeScript SDK", () => {
  it.live(
    "reads the workspace and writes a draft through a local server",
    () =>
      Effect.gen(function* () {
        // The test server listens on a local port; the SDK reaches it with the global fetch.
        const baseUrl = HttpServer.formatAddress((yield* HttpServer.HttpServer).address).replace(
          /\/$/u,
          "",
        );

        // A workspace and an API key, made as the web app makes them.
        const owner = yield* signUp("sdk");
        const workspaceId = WorkspaceId.make("ws-sdk");
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic workspace", slug: slugOf("sdk") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const apiKey = yield* secretOf(owner, workspaceId, [
          "member:read",
          "social-accounts:read",
          "social-accounts:connect",
          "post:read",
          "post:create",
          "post:update",
          "ads:read",
          "analytics:read",
          "inbox:read",
          "messages:read",
          "post:schedule",
          "post:publish",
        ]);

        const client = createPeal({ apiKey, baseUrl });
        const workspace = yield* Effect.promise(() => workspaceGet({ client }));
        assert.strictEqual(workspace.response?.status, 200);
        assert.deepInclude(workspace.data, { id: workspaceId });

        const refused = yield* Effect.promise(() =>
          workspaceGet({ client: createPeal({ apiKey: "synthetic-not-a-key", baseUrl }) }),
        );
        assert.strictEqual(refused.response?.status, 401);
        assert.deepInclude(refused.error, { code: "unauthenticated" });

        const empty = yield* Effect.promise(() => postsList({ client, query: { limit: 10 } }));
        assert.strictEqual(empty.response?.status, 200);
        assert.deepStrictEqual(empty.data?.items, []);

        const emptyComments = yield* Effect.promise(() => commentsList({ client }));
        assert.strictEqual(emptyComments.response?.status, 200);
        assert.deepStrictEqual(emptyComments.data?.items, []);
        assert.deepStrictEqual(emptyComments.data?.partialFailures, []);

        // A draft for a social account the workspace does not have is a draft all the same: it is checked when it gets a time.
        const draft = yield* Effect.promise(() =>
          postsCreate({
            client,
            headers: { "idempotency-key": "synthetic-sdk-draft" },
            body: {
              content: { parts: [{ text: "Written through the SDK" }] },
              targets: [{ socialAccountId: "synthetic-account" }],
            },
          }),
        );
        assert.strictEqual(draft.response?.status, 200, JSON.stringify(draft.error));
        assert.deepInclude(draft.data, { status: "draft" });

        // A target's options are typed per platform: a draft keeps them
        // unfinished (YouTube needs `madeForKids` to schedule), and a read
        // narrows them on `platform`.
        const withOptions = yield* Effect.promise(() =>
          postsCreate({
            client,
            headers: { "idempotency-key": "synthetic-sdk-draft-options" },
            body: {
              content: { parts: [{ text: "Written through the SDK, with options" }] },
              targets: [
                {
                  socialAccountId: "synthetic-account",
                  options: { platform: "youtube", title: "Synthetic title", privacy: "unlisted" },
                },
              ],
            },
          }),
        );
        assert.strictEqual(withOptions.response?.status, 200, JSON.stringify(withOptions.error));
        const post = yield* Effect.promise(() =>
          postsGet({ client, path: { postId: withOptions.data!.id } }),
        );
        assert.strictEqual(post.response?.status, 200, JSON.stringify(post.error));
        const options = post.data?.targets[0]?.options;
        assert.strictEqual(
          options?.platform === "youtube" ? options.title : undefined,
          "Synthetic title",
        );

        const networks = yield* Effect.promise(() => adsListNetworks({ client }));
        assert.strictEqual(networks.response?.status, 200, JSON.stringify(networks.error));
        assert.strictEqual(networks.data?.items.length, 9);
        assert.deepStrictEqual(
          networks.data?.items.slice(0, 2).map(({ network, mode, spends }) => ({
            network,
            mode,
            spends,
          })),
          [
            { network: "meta", mode: "spend", spends: true },
            { network: "google", mode: "read", spends: true },
          ],
        );
        assert.strictEqual(networks.data?.items[0]?.capabilities?.messagingAds, true);
        assert.strictEqual(networks.data?.items[1]?.capabilities?.keywords, true);

        const adAccounts = yield* Effect.promise(() => adsListAccounts({ client }));
        assert.strictEqual(adAccounts.response?.status, 200, JSON.stringify(adAccounts.error));
        assert.deepStrictEqual(adAccounts.data?.items, []);

        const boosts = yield* Effect.promise(() => adsListBoosts({ client }));
        assert.strictEqual(boosts.response?.status, 200, JSON.stringify(boosts.error));
        assert.deepStrictEqual(boosts.data?.items, []);

        const postInsights = yield* Effect.promise(() =>
          adsGetPostInsights({ client, query: { postId: draft.data!.id } }),
        );
        assert.strictEqual(postInsights.response?.status, 200, JSON.stringify(postInsights.error));
        assert.deepStrictEqual(postInsights.data, { postId: draft.data!.id, boosts: [] });

        // Copy the draft through the SDK
        const copied = yield* Effect.promise(() =>
          postsCopy({
            client,
            path: { postId: draft.data!.id },
            headers: { "idempotency-key": "synthetic-sdk-copy" },
          }),
        );
        assert.strictEqual(copied.response?.status, 200, JSON.stringify(copied.error));
        assert.notStrictEqual(copied.data?.id, draft.data?.id);
        assert.strictEqual(copied.data?.status, "draft");

        // Pre-flight validation through the SDK
        const validation = yield* Effect.promise(() =>
          validatePost({
            client,
            body: {
              content: { parts: [{ text: "Validated through the SDK" }] },
              targets: [{ socialAccountId: "synthetic-account" }],
            },
          }),
        );
        assert.strictEqual(validation.response?.status, 200, JSON.stringify(validation.error));
        assert.strictEqual(validation.data?.valid, true);

        const length = yield* Effect.promise(() =>
          validatePostLength({
            client,
            body: { text: "Check https://example.com/abc", platforms: ["x"] },
          }),
        );
        assert.strictEqual(length.response?.status, 200, JSON.stringify(length.error));
        assert.strictEqual(length.data?.platforms[0]?.limits[0]?.length, 29);

        const mediaFit = yield* Effect.promise(() =>
          validateMedia({
            client,
            body: { contentType: "image/png", byteSize: 1024, platforms: ["x", "bluesky"] },
          }),
        );
        assert.strictEqual(mediaFit.response?.status, 200, JSON.stringify(mediaFit.error));
        assert.strictEqual(mediaFit.data?.valid, true);

        // Bulk CSV import dry-run through the SDK
        const csvDryRun = yield* Effect.promise(() =>
          postsBulkImport({
            client,
            headers: { "idempotency-key": "synthetic-sdk-csv" },
            body: {
              csv: 'text,social_accounts,at\n"Hello from CSV",synthetic-account,2027-06-15T10:00:00Z',
              dryRun: true,
            },
          }),
        );
        assert.strictEqual(csvDryRun.response?.status, 200, JSON.stringify(csvDryRun.error));
        assert.strictEqual(csvDryRun.data?.dryRun, true);

        // Post-level actions and lookup creators through the SDK
        const targetId = draft.data!.targets[0]!.id;
        const retryDraft = yield* Effect.promise(() =>
          postsRetry({
            client,
            path: { postId: draft.data!.id },
            headers: { "idempotency-key": "synthetic-sdk-retry-draft" },
          }),
        );
        assert.strictEqual(retryDraft.response?.status, 409);

        const pinDraft = yield* Effect.promise(() =>
          postsPinTarget({
            client,
            path: { postId: draft.data!.id, targetId },
            headers: { "idempotency-key": "synthetic-sdk-pin-draft" },
          }),
        );
        assert.strictEqual(pinDraft.response?.status, 409);

        const unpinDraft = yield* Effect.promise(() =>
          postsUnpinTarget({
            client,
            path: { postId: draft.data!.id, targetId },
            headers: { "idempotency-key": "synthetic-sdk-unpin-draft" },
          }),
        );
        assert.strictEqual(unpinDraft.response?.status, 409);

        const commentsDraft = yield* Effect.promise(() =>
          postsSetCommentsEnabled({
            client,
            path: { postId: draft.data!.id, targetId },
            headers: { "idempotency-key": "synthetic-sdk-comments-draft" },
            body: { enabled: false },
          }),
        );
        assert.strictEqual(commentsDraft.response?.status, 409);

        const metadataDraft = yield* Effect.promise(() =>
          postsUpdateTargetMetadata({
            client,
            path: { postId: draft.data!.id, targetId },
            headers: { "idempotency-key": "synthetic-sdk-meta-draft" },
            body: { title: "Updated" },
          }),
        );
        assert.strictEqual(metadataDraft.response?.status, 409);

        const missingPlaylist = yield* Effect.promise(() =>
          lookupsCreateYouTubePlaylist({
            client,
            path: { socialAccountId: "synthetic-missing-yt" },
            headers: { "idempotency-key": "synthetic-sdk-playlist" },
            body: { title: "Demo" },
          }),
        );
        assert.strictEqual(missingPlaylist.response?.status, 404);

        const missingBoard = yield* Effect.promise(() =>
          lookupsCreatePinterestBoard({
            client,
            path: { socialAccountId: "synthetic-missing-pin" },
            headers: { "idempotency-key": "synthetic-sdk-board" },
            body: { name: "Demo" },
          }),
        );
        assert.strictEqual(missingBoard.response?.status, 404);

        // Account health summary & external posts through the SDK
        const healthAll = yield* Effect.promise(() => socialAccountsHealthSummary({ client }));
        assert.strictEqual(healthAll.response?.status, 200, JSON.stringify(healthAll.error));
        assert.strictEqual(healthAll.data?.summary.total, 0);

        const missingHealth = yield* Effect.promise(() =>
          socialAccountsHealth({ client, path: { socialAccountId: "synthetic-missing-acc" } }),
        );
        assert.strictEqual(missingHealth.response?.status, 404);

        const missingPosts = yield* Effect.promise(() =>
          socialAccountsListPosts({ client, path: { socialAccountId: "synthetic-missing-acc" } }),
        );
        assert.strictEqual(missingPosts.response?.status, 404);

        // Programmatic connect + BYO OAuth apps through the SDK
        const platformsRes = yield* Effect.promise(() => connectPlatforms({ client }));
        assert.strictEqual(platformsRes.response?.status, 200, JSON.stringify(platformsRes.error));
        assert.isTrue((platformsRes.data?.platforms.length ?? 0) > 0);

        const createdOAuthApp = yield* Effect.promise(() =>
          oauthAppsCreate({
            client,
            headers: { "idempotency-key": "synthetic-sdk-oauth-app" },
            body: {
              platform: "slack",
              name: "Synthetic SDK OAuth App",
              clientId: "synthetic-sdk-client-id",
              clientSecret: "synthetic-sdk-client-secret",
            },
          }),
        );
        assert.strictEqual(
          createdOAuthApp.response?.status,
          200,
          JSON.stringify(createdOAuthApp.error),
        );
        const oauthAppId = createdOAuthApp.data!.id;

        const listedOAuthApps = yield* Effect.promise(() => oauthAppsList({ client }));
        assert.strictEqual(listedOAuthApps.response?.status, 200);
        assert.strictEqual(listedOAuthApps.data?.items.length, 1);

        const removedOAuthApp = yield* Effect.promise(() =>
          oauthAppsRemove({
            client,
            path: { oauthAppId },
            headers: { "idempotency-key": "synthetic-sdk-oauth-app-rm" },
          }),
        );
        assert.strictEqual(removedOAuthApp.response?.status, 204);

        const connectedSecret = yield* Effect.promise(() =>
          connectSecret({
            client,
            path: { platform: "bluesky" },
            headers: { "idempotency-key": "synthetic-sdk-secret-connect" },
            body: { identifier: "synthetic-sdk.bsky.social", secret: "synthetic-sdk-app-pass" },
          }),
        );
        assert.strictEqual(
          connectedSecret.response?.status,
          200,
          JSON.stringify(connectedSecret.error),
        );
        assert.strictEqual(connectedSecret.data?.status, "connected");

        // Analytics JSON endpoints through the generated SDK.
        const analyticsPostsRes = yield* Effect.promise(() =>
          analyticsPosts({
            client,
            query: { from: "2026-11-01", to: "2026-11-10", sort: "engagementRate", order: "desc" },
          }),
        );
        assert.strictEqual(analyticsPostsRes.response?.status, 200);
        assert.deepStrictEqual(analyticsPostsRes.data?.items, []);

        const dashboardRes = yield* Effect.promise(() =>
          analyticsDashboard({ client, query: { from: "2026-11-01", to: "2026-11-10" } }),
        );
        assert.strictEqual(dashboardRes.response?.status, 200);
        assert.strictEqual(dashboardRes.data?.totals.posts, 0);
        assert.isNull(dashboardRes.data?.totals.views);
        assert.isNull(dashboardRes.data?.totals.engagementRate);

        const dailyRes = yield* Effect.promise(() =>
          analyticsDailyMetrics({ client, query: { from: "2026-11-01", to: "2026-11-03" } }),
        );
        assert.strictEqual(dailyRes.response?.status, 200);
        assert.strictEqual(dailyRes.data?.days.length, 3);

        const followersRes = yield* Effect.promise(() =>
          analyticsFollowerStats({
            client,
            query: { from: "2026-11-01", to: "2026-11-10", granularity: "weekly" },
          }),
        );
        assert.strictEqual(followersRes.response?.status, 200);
        assert.strictEqual(followersRes.data?.granularity, "weekly");
        assert.isNull(followersRes.data?.currentFollowers);

        const externalRes = yield* Effect.promise(() =>
          analyticsExternalPosts({
            client,
            query: { from: "2026-11-01", to: "2026-11-10" },
          }),
        );
        assert.strictEqual(externalRes.response?.status, 200);
        assert.deepStrictEqual(externalRes.data?.items, []);

        const syncRes = yield* Effect.promise(() =>
          analyticsSyncExternalPosts({
            client,
            headers: { "idempotency-key": "synthetic-sdk-sync-external" },
            body: {},
          }),
        );
        assert.strictEqual(syncRes.response?.status, 200);
        assert.deepStrictEqual(syncRes.data?.totals, {
          imported: 0,
          updated: 0,
          skippedExisting: 0,
          skippedExpired: 0,
        });

        const deltaRes = yield* Effect.promise(() => analyticsDelta({ client }));
        assert.strictEqual(deltaRes.response?.status, 200);
        assert.deepStrictEqual(deltaRes.data?.posts, []);
        assert.strictEqual(deltaRes.data?.hasMore, false);

        const decayRes = yield* Effect.promise(() =>
          analyticsContentDecay({ client, query: { from: "2026-11-01", to: "2026-11-10" } }),
        );
        assert.strictEqual(decayRes.response?.status, 200);
        assert.strictEqual(decayRes.data?.totalPosts, 0);

        const freqRes = yield* Effect.promise(() =>
          analyticsPostingFrequency({ client, query: { from: "2026-11-01", to: "2026-11-10" } }),
        );
        assert.strictEqual(freqRes.response?.status, 200);
        assert.isNull(freqRes.data?.correlation);

        // Queue next-slot, preview, reshuffle, and default-queue scheduling through the generated SDK.
        const createdQueue = yield* Effect.promise(() =>
          queuesCreate({
            client,
            headers: { "idempotency-key": "synthetic-sdk-queue" },
            body: {
              name: "SDK Mornings",
              week: [
                { day: "monday", time: "09:00" },
                { day: "thursday", time: "09:00" },
              ],
              timeZone: "Europe/Paris",
              socialAccountIds: [],
            },
          }),
        );
        assert.strictEqual(createdQueue.response?.status, 200, JSON.stringify(createdQueue.error));
        assert.strictEqual(createdQueue.data?.isDefault, true);
        const queueId = createdQueue.data?.id ?? "";

        const nextSlotRes = yield* Effect.promise(() =>
          queuesNextSlot({ client, path: { queueId } }),
        );
        assert.strictEqual(nextSlotRes.response?.status, 200);
        assert.strictEqual(nextSlotRes.data?.timeZone, "Europe/Paris");
        assert.strictEqual(nextSlotRes.data?.time, "09:00");

        const previewRes = yield* Effect.promise(() =>
          queuesPreview({ client, path: { queueId }, query: { count: "3" } }),
        );
        assert.strictEqual(previewRes.response?.status, 200);
        assert.strictEqual(previewRes.data?.free.length, 3);
        assert.strictEqual(previewRes.data?.free[0]?.at, nextSlotRes.data?.at);

        const reshuffleRes = yield* Effect.promise(() =>
          queuesReshuffle({
            client,
            path: { queueId },
            headers: { "idempotency-key": "synthetic-sdk-queue-reshuffle" },
          }),
        );
        assert.strictEqual(reshuffleRes.response?.status, 200);
        assert.strictEqual(reshuffleRes.data?.moved, 0);
        assert.strictEqual(reshuffleRes.data?.queue.id, queueId);

        // Staggered per-target scheduling and schedule editing via PUT /api/v1/posts/{postId}.
        const bskyAccountId =
          connectedSecret.data?.status === "connected"
            ? (connectedSecret.data.socialAccountIds[0] ?? "")
            : "";
        const staggeredRes = yield* Effect.promise(() =>
          postsCreate({
            client,
            headers: { "idempotency-key": "synthetic-sdk-staggered" },
            body: {
              content: { parts: [{ text: "Staggered launch through the SDK" }] },
              targets: [
                {
                  socialAccountId: bskyAccountId,
                  schedule: {
                    type: "wallClock",
                    date: "2027-07-15",
                    time: "14:00",
                    timeZone: "Europe/Paris",
                  },
                },
              ],
              schedule: {
                type: "at",
                at: "2027-07-15T09:00:00Z",
                timeZone: "UTC",
              },
            },
          }),
        );
        assert.strictEqual(staggeredRes.response?.status, 200, JSON.stringify(staggeredRes.error));
        assert.strictEqual(staggeredRes.data?.status, "scheduled");
        assert.strictEqual(staggeredRes.data?.targets[0]?.scheduledAt, "2027-07-15T12:00:00.000Z");
        assert.strictEqual(staggeredRes.data?.targets[0]?.timeZone, "Europe/Paris");

        const editedScheduleRes = yield* Effect.promise(() =>
          postsEdit({
            client,
            path: { postId: staggeredRes.data?.id ?? "" },
            headers: { "idempotency-key": "synthetic-sdk-staggered-edit" },
            body: {
              content: { parts: [{ text: "Rescheduled through the SDK" }] },
              targets: [{ socialAccountId: bskyAccountId }],
              schedule: {
                type: "at",
                at: "2027-07-16T10:00:00Z",
                timeZone: "UTC",
                queueId: null,
              },
            },
          }),
        );
        assert.strictEqual(
          editedScheduleRes.response?.status,
          200,
          JSON.stringify(editedScheduleRes.error),
        );
        assert.strictEqual(editedScheduleRes.data?.scheduledAt, "2027-07-16T10:00:00.000Z");
        assert.strictEqual(
          editedScheduleRes.data?.targets[0]?.scheduledAt,
          "2027-07-16T10:00:00.000Z",
        );
        assert.strictEqual(editedScheduleRes.data?.revision, 2);

        // Evergreen recycling lifecycle through the generated SDK.
        const recyclingCreated = yield* Effect.promise(() =>
          recyclingCreate({
            client,
            headers: { "idempotency-key": "synthetic-sdk-recycling-create" },
            body: {
              postId: staggeredRes.data?.id ?? "",
              interval: { count: 2, unit: "weeks" },
              ending: { count: 5 },
              variants: [{ text: "SDK recycling variant" }],
            },
          }),
        );
        assert.strictEqual(
          recyclingCreated.response?.status,
          200,
          JSON.stringify(recyclingCreated.error),
        );
        const ruleId = recyclingCreated.data?.id ?? "";
        assert.strictEqual(recyclingCreated.data?.status, "active");

        const recyclingListed = yield* Effect.promise(() => recyclingList({ client }));
        assert.strictEqual(recyclingListed.response?.status, 200);
        assert.strictEqual(recyclingListed.data?.items.length, 1);

        const recyclingPaused = yield* Effect.promise(() =>
          recyclingPause({
            client,
            path: { ruleId },
            headers: { "idempotency-key": "synthetic-sdk-recycling-pause" },
          }),
        );
        assert.strictEqual(recyclingPaused.response?.status, 200);
        assert.strictEqual(recyclingPaused.data?.status, "paused");

        const recyclingResumed = yield* Effect.promise(() =>
          recyclingResume({
            client,
            path: { ruleId },
            headers: { "idempotency-key": "synthetic-sdk-recycling-resume" },
            body: {},
          }),
        );
        assert.strictEqual(recyclingResumed.response?.status, 200);
        assert.strictEqual(recyclingResumed.data?.status, "active");

        const recyclingStopped = yield* Effect.promise(() =>
          recyclingStop({
            client,
            path: { ruleId },
            headers: { "idempotency-key": "synthetic-sdk-recycling-stop" },
          }),
        );
        assert.strictEqual(recyclingStopped.response?.status, 200);
        assert.strictEqual(recyclingStopped.data?.status, "ended");
        assert.strictEqual(recyclingStopped.data?.endReason, "stopped");

        // Automated feeds lifecycle through the generated SDK (address validation, create, list, update, move, pause, resume, items, delete).
        const feedPreviewRefused = yield* Effect.promise(() =>
          feedsPreview({
            client,
            headers: { "idempotency-key": "synthetic-sdk-feed-preview" },
            body: { address: "http://insecure.example/rss.xml" },
          }),
        );
        assert.strictEqual(feedPreviewRefused.response?.status, 422);

        const feedCreated = yield* Effect.promise(() =>
          feedsCreate({
            client,
            headers: { "idempotency-key": "synthetic-sdk-feed-create" },
            body: {
              address: "https://receiver.fake.invalid/rss.xml",
              mode: { type: "draft" },
              socialAccounts: [{ socialAccountId: bskyAccountId }],
              template: "{title}\n\n{link}",
            },
          }),
        );
        assert.strictEqual(feedCreated.response?.status, 200, JSON.stringify(feedCreated.error));
        const feedId = feedCreated.data?.id ?? "";

        const feedsListed = yield* Effect.promise(() => feedsList({ client }));
        assert.strictEqual(feedsListed.response?.status, 200);
        assert.strictEqual(feedsListed.data?.items.length, 1);

        const feedUpdated = yield* Effect.promise(() =>
          feedsUpdate({
            client,
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-update" },
            body: {
              mode: { type: "queue", queueId: null },
              socialAccounts: [{ socialAccountId: bskyAccountId }],
              template: "{title} — {link}",
            },
          }),
        );
        assert.strictEqual(feedUpdated.response?.status, 200);
        assert.strictEqual(feedUpdated.data?.mode.type, "queue");

        const feedMoved = yield* Effect.promise(() =>
          feedsMove({
            client,
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-move" },
            body: { address: "https://receiver.fake.invalid/atom.xml" },
          }),
        );
        assert.strictEqual(feedMoved.response?.status, 200);

        const feedPaused = yield* Effect.promise(() =>
          feedsPause({
            client,
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-pause" },
          }),
        );
        assert.strictEqual(feedPaused.response?.status, 200);
        assert.strictEqual(feedPaused.data?.status, "paused");

        const feedResumed = yield* Effect.promise(() =>
          feedsResume({
            client,
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-resume" },
          }),
        );
        assert.strictEqual(feedResumed.response?.status, 200);
        assert.strictEqual(feedResumed.data?.status, "active");

        const feedItemsRes = yield* Effect.promise(() => feedsItems({ client, path: { feedId } }));
        assert.strictEqual(feedItemsRes.response?.status, 200);
        assert.isArray(feedItemsRes.data?.items);

        const feedDeleted = yield* Effect.promise(() =>
          feedsDelete({
            client,
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-delete" },
          }),
        );
        assert.strictEqual(feedDeleted.response?.status, 204);

        const convsRes = yield* Effect.promise(() => messagesList({ client }));
        assert.strictEqual(convsRes.response?.status, 200);
        assert.deepStrictEqual(convsRes.data?.items, []);
        assert.deepStrictEqual(convsRes.data?.partialFailures, []);

        const unreadRes = yield* Effect.promise(() => messagesUnreadCount({ client }));
        assert.strictEqual(unreadRes.response?.status, 200);
        assert.strictEqual(unreadRes.data?.total, 0);
        assert.deepStrictEqual(unreadRes.data?.bySocialAccount, []);

        const alertsRes = yield* Effect.promise(() => adsListAlerts({ client }));
        assert.strictEqual(alertsRes.response?.status, 200);
        assert.deepStrictEqual(alertsRes.data?.items, []);

        const changesRes = yield* Effect.promise(() => adsCreativesListStagedChanges({ client }));
        assert.strictEqual(changesRes.response?.status, 200);
        assert.deepStrictEqual(changesRes.data?.items, []);

        const reviewsRes = yield* Effect.promise(() => reviewsList({ client }));
        assert.strictEqual(reviewsRes.response?.status, 200);
        assert.deepStrictEqual(reviewsRes.data?.items, []);

        const mentionsRes = yield* Effect.promise(() => mentionsList({ client }));
        assert.strictEqual(mentionsRes.response?.status, 200);
        assert.deepStrictEqual(mentionsRes.data?.items, []);

        const contactsRes = yield* Effect.promise(() => contactsList({ client }));
        assert.strictEqual(contactsRes.response?.status, 200);
        assert.deepStrictEqual(contactsRes.data?.items, []);

        const fieldsRes = yield* Effect.promise(() => customFieldsList({ client }));
        assert.strictEqual(fieldsRes.response?.status, 200);
        assert.deepStrictEqual(fieldsRes.data?.items, []);

        const labelsRes = yield* Effect.promise(() =>
          labelsList({ client, query: { socialAccountId: "synthetic-missing-page" } }),
        );
        assert.strictEqual(labelsRes.response?.status, 404);

        const broadcastsRes = yield* Effect.promise(() => broadcastsList({ client }));
        assert.strictEqual(broadcastsRes.response?.status, 200);
        assert.deepStrictEqual(broadcastsRes.data?.items, []);

        const inboxAnalyticsRes = yield* Effect.promise(() => inboxAnalyticsVolume({ client }));
        assert.strictEqual(inboxAnalyticsRes.response?.status, 200);
        assert.strictEqual(inboxAnalyticsRes.data?.totals.total, 0);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
