import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { createPeal, paginate, PealApiError } from "@peal-social/sdk";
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
import { eventually, ports } from "./support.ts";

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

        const peal = createPeal({ apiKey, baseUrl });
        const workspace = yield* Effect.promise(() => peal.workspace.get());
        assert.strictEqual(workspace.response?.status, 200);
        assert.deepInclude(workspace.data, { id: workspaceId });

        const refused = yield* Effect.promise(() =>
          createPeal({ apiKey: "synthetic-not-a-key", baseUrl }).workspace.get(),
        );
        assert.strictEqual(refused.response?.status, 401);
        assert.instanceOf(refused.error, PealApiError);
        assert.deepInclude(refused.error, { code: "unauthenticated" });

        const empty = yield* Effect.promise(() => peal.posts.list({ query: { limit: 10 } }));
        assert.strictEqual(empty.response?.status, 200);
        assert.deepStrictEqual(empty.data?.items, []);

        const emptyComments = yield* Effect.promise(() => peal.comments.list());
        assert.strictEqual(emptyComments.response?.status, 200);
        assert.deepStrictEqual(emptyComments.data?.items, []);
        assert.deepStrictEqual(emptyComments.data?.partialFailures, []);

        // A draft for a social account the workspace does not have is a draft all the same: it is checked when it gets a time.
        const draft = yield* Effect.promise(() =>
          peal.posts.create({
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
          peal.posts.create({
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
          peal.posts.get({ path: { postId: withOptions.data!.id } }),
        );
        assert.strictEqual(post.response?.status, 200, JSON.stringify(post.error));
        const options = post.data?.targets[0]?.options;
        assert.strictEqual(
          options?.platform === "youtube" ? options.title : undefined,
          "Synthetic title",
        );

        // `paginate` reads a listing page after page: with one post a page,
        // it gives the workspace's three posts in the listing's order.
        const third = yield* Effect.promise(() =>
          peal.posts.create({
            headers: { "idempotency-key": "synthetic-sdk-draft-third" },
            body: {
              content: { parts: [{ text: "Written through the SDK, third" }] },
              targets: [{ socialAccountId: "synthetic-account" }],
            },
            throwOnError: true,
          }),
        );
        const listed = yield* eventually(
          Effect.promise(() => peal.posts.list({ query: { limit: 100 }, throwOnError: true })),
          ({ data }) => data.items.length >= 3,
        );
        const paged = yield* Effect.promise(async () => {
          const ids: string[] = [];
          for await (const item of paginate((page) =>
            peal.posts.list({ query: { ...page, limit: 1 }, throwOnError: true }),
          )) {
            ids.push(item.id);
          }
          return ids;
        });
        assert.deepStrictEqual(
          [...paged].sort(),
          [draft.data!.id, withOptions.data!.id, third.data.id].sort(),
        );
        assert.deepStrictEqual(
          paged,
          listed.data.items.map((item) => item.id),
        );

        const networks = yield* Effect.promise(() => peal.ads.listNetworks());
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

        const adAccounts = yield* Effect.promise(() => peal.ads.listAccounts());
        assert.strictEqual(adAccounts.response?.status, 200, JSON.stringify(adAccounts.error));
        assert.deepStrictEqual(adAccounts.data?.items, []);

        const boosts = yield* Effect.promise(() => peal.ads.listBoosts());
        assert.strictEqual(boosts.response?.status, 200, JSON.stringify(boosts.error));
        assert.deepStrictEqual(boosts.data?.items, []);

        const postInsights = yield* Effect.promise(() =>
          peal.ads.getPostInsights({ query: { postId: draft.data!.id } }),
        );
        assert.strictEqual(postInsights.response?.status, 200, JSON.stringify(postInsights.error));
        assert.deepStrictEqual(postInsights.data, { postId: draft.data!.id, boosts: [] });

        // Copy the draft through the SDK
        const copied = yield* Effect.promise(() =>
          peal.posts.copy({
            path: { postId: draft.data!.id },
            headers: { "idempotency-key": "synthetic-sdk-copy" },
          }),
        );
        assert.strictEqual(copied.response?.status, 200, JSON.stringify(copied.error));
        assert.notStrictEqual(copied.data?.id, draft.data?.id);
        assert.strictEqual(copied.data?.status, "draft");

        // Pre-flight validation through the SDK
        const validation = yield* Effect.promise(() =>
          peal.validate.post({
            body: {
              content: { parts: [{ text: "Validated through the SDK" }] },
              targets: [{ socialAccountId: "synthetic-account" }],
            },
          }),
        );
        assert.strictEqual(validation.response?.status, 200, JSON.stringify(validation.error));
        assert.strictEqual(validation.data?.valid, true);

        const length = yield* Effect.promise(() =>
          peal.validate.postLength({
            body: { text: "Check https://example.com/abc", platforms: ["x"] },
          }),
        );
        assert.strictEqual(length.response?.status, 200, JSON.stringify(length.error));
        assert.strictEqual(length.data?.platforms[0]?.limits[0]?.length, 29);

        const mediaFit = yield* Effect.promise(() =>
          peal.validate.media({
            body: { contentType: "image/png", byteSize: 1024, platforms: ["x", "bluesky"] },
          }),
        );
        assert.strictEqual(mediaFit.response?.status, 200, JSON.stringify(mediaFit.error));
        assert.strictEqual(mediaFit.data?.valid, true);

        // Bulk CSV import dry-run through the SDK
        const csvDryRun = yield* Effect.promise(() =>
          peal.posts.bulkImport({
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
          peal.posts.retry({
            path: { postId: draft.data!.id },
            headers: { "idempotency-key": "synthetic-sdk-retry-draft" },
          }),
        );
        assert.strictEqual(retryDraft.response?.status, 409);

        const pinDraft = yield* Effect.promise(() =>
          peal.posts.pinTarget({
            path: { postId: draft.data!.id, targetId },
            headers: { "idempotency-key": "synthetic-sdk-pin-draft" },
          }),
        );
        assert.strictEqual(pinDraft.response?.status, 409);

        const unpinDraft = yield* Effect.promise(() =>
          peal.posts.unpinTarget({
            path: { postId: draft.data!.id, targetId },
            headers: { "idempotency-key": "synthetic-sdk-unpin-draft" },
          }),
        );
        assert.strictEqual(unpinDraft.response?.status, 409);

        const commentsDraft = yield* Effect.promise(() =>
          peal.posts.setCommentsEnabled({
            path: { postId: draft.data!.id, targetId },
            headers: { "idempotency-key": "synthetic-sdk-comments-draft" },
            body: { enabled: false },
          }),
        );
        assert.strictEqual(commentsDraft.response?.status, 409);

        const metadataDraft = yield* Effect.promise(() =>
          peal.posts.updateTargetMetadata({
            path: { postId: draft.data!.id, targetId },
            headers: { "idempotency-key": "synthetic-sdk-meta-draft" },
            body: { title: "Updated" },
          }),
        );
        assert.strictEqual(metadataDraft.response?.status, 409);

        const missingPlaylist = yield* Effect.promise(() =>
          peal.lookups.createYouTubePlaylist({
            path: { socialAccountId: "synthetic-missing-yt" },
            headers: { "idempotency-key": "synthetic-sdk-playlist" },
            body: { title: "Demo" },
          }),
        );
        assert.strictEqual(missingPlaylist.response?.status, 404);

        const missingBoard = yield* Effect.promise(() =>
          peal.lookups.createPinterestBoard({
            path: { socialAccountId: "synthetic-missing-pin" },
            headers: { "idempotency-key": "synthetic-sdk-board" },
            body: { name: "Demo" },
          }),
        );
        assert.strictEqual(missingBoard.response?.status, 404);

        // Account health summary & external posts through the SDK
        const healthAll = yield* Effect.promise(() => peal.socialAccounts.healthSummary());
        assert.strictEqual(healthAll.response?.status, 200, JSON.stringify(healthAll.error));
        assert.strictEqual(healthAll.data?.summary.total, 0);

        const missingHealth = yield* Effect.promise(() =>
          peal.socialAccounts.health({ path: { socialAccountId: "synthetic-missing-acc" } }),
        );
        assert.strictEqual(missingHealth.response?.status, 404);

        const missingPosts = yield* Effect.promise(() =>
          peal.socialAccounts.listPosts({ path: { socialAccountId: "synthetic-missing-acc" } }),
        );
        assert.strictEqual(missingPosts.response?.status, 404);

        // Programmatic connect + BYO OAuth apps through the SDK
        const platformsRes = yield* Effect.promise(() => peal.connect.platforms());
        assert.strictEqual(platformsRes.response?.status, 200, JSON.stringify(platformsRes.error));
        assert.isTrue((platformsRes.data?.platforms.length ?? 0) > 0);

        const createdOAuthApp = yield* Effect.promise(() =>
          peal.oauthApps.create({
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

        const listedOAuthApps = yield* Effect.promise(() => peal.oauthApps.list());
        assert.strictEqual(listedOAuthApps.response?.status, 200);
        assert.strictEqual(listedOAuthApps.data?.items.length, 1);

        const removedOAuthApp = yield* Effect.promise(() =>
          peal.oauthApps.remove({
            path: { oauthAppId },
            headers: { "idempotency-key": "synthetic-sdk-oauth-app-rm" },
          }),
        );
        assert.strictEqual(removedOAuthApp.response?.status, 204);

        const connectedSecret = yield* Effect.promise(() =>
          peal.connect.secret({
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
          peal.analytics.posts({
            query: { from: "2026-11-01", to: "2026-11-10", sort: "engagementRate", order: "desc" },
          }),
        );
        assert.strictEqual(analyticsPostsRes.response?.status, 200);
        assert.deepStrictEqual(analyticsPostsRes.data?.items, []);

        const dashboardRes = yield* Effect.promise(() =>
          peal.analytics.dashboard({ query: { from: "2026-11-01", to: "2026-11-10" } }),
        );
        assert.strictEqual(dashboardRes.response?.status, 200);
        assert.strictEqual(dashboardRes.data?.totals.posts, 0);
        assert.isNull(dashboardRes.data?.totals.views);
        assert.isNull(dashboardRes.data?.totals.engagementRate);

        const dailyRes = yield* Effect.promise(() =>
          peal.analytics.dailyMetrics({ query: { from: "2026-11-01", to: "2026-11-03" } }),
        );
        assert.strictEqual(dailyRes.response?.status, 200);
        assert.strictEqual(dailyRes.data?.days.length, 3);

        const followersRes = yield* Effect.promise(() =>
          peal.analytics.followerStats({
            query: { from: "2026-11-01", to: "2026-11-10", granularity: "weekly" },
          }),
        );
        assert.strictEqual(followersRes.response?.status, 200);
        assert.strictEqual(followersRes.data?.granularity, "weekly");
        assert.isNull(followersRes.data?.currentFollowers);

        const externalRes = yield* Effect.promise(() =>
          peal.analytics.externalPosts({
            query: { from: "2026-11-01", to: "2026-11-10" },
          }),
        );
        assert.strictEqual(externalRes.response?.status, 200);
        assert.deepStrictEqual(externalRes.data?.items, []);

        const syncRes = yield* Effect.promise(() =>
          peal.analytics.syncExternalPosts({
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

        const deltaRes = yield* Effect.promise(() => peal.analytics.delta());
        assert.strictEqual(deltaRes.response?.status, 200);
        assert.deepStrictEqual(deltaRes.data?.posts, []);
        assert.strictEqual(deltaRes.data?.hasMore, false);

        const decayRes = yield* Effect.promise(() =>
          peal.analytics.contentDecay({ query: { from: "2026-11-01", to: "2026-11-10" } }),
        );
        assert.strictEqual(decayRes.response?.status, 200);
        assert.strictEqual(decayRes.data?.totalPosts, 0);

        const freqRes = yield* Effect.promise(() =>
          peal.analytics.postingFrequency({ query: { from: "2026-11-01", to: "2026-11-10" } }),
        );
        assert.strictEqual(freqRes.response?.status, 200);
        assert.isNull(freqRes.data?.correlation);

        // Queue next-slot, preview, reshuffle, and default-queue scheduling through the generated SDK.
        const createdQueue = yield* Effect.promise(() =>
          peal.queues.create({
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
          peal.queues.nextSlot({ path: { queueId } }),
        );
        assert.strictEqual(nextSlotRes.response?.status, 200);
        assert.strictEqual(nextSlotRes.data?.timeZone, "Europe/Paris");
        assert.strictEqual(nextSlotRes.data?.time, "09:00");

        const previewRes = yield* Effect.promise(() =>
          peal.queues.preview({ path: { queueId }, query: { count: "3" } }),
        );
        assert.strictEqual(previewRes.response?.status, 200);
        assert.strictEqual(previewRes.data?.free.length, 3);
        assert.strictEqual(previewRes.data?.free[0]?.at, nextSlotRes.data?.at);

        const reshuffleRes = yield* Effect.promise(() =>
          peal.queues.reshuffle({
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
          peal.posts.create({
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
          peal.posts.edit({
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
          peal.recycling.create({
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

        const recyclingListed = yield* Effect.promise(() => peal.recycling.list());
        assert.strictEqual(recyclingListed.response?.status, 200);
        assert.strictEqual(recyclingListed.data?.items.length, 1);

        const recyclingPaused = yield* Effect.promise(() =>
          peal.recycling.pause({
            path: { ruleId },
            headers: { "idempotency-key": "synthetic-sdk-recycling-pause" },
          }),
        );
        assert.strictEqual(recyclingPaused.response?.status, 200);
        assert.strictEqual(recyclingPaused.data?.status, "paused");

        const recyclingResumed = yield* Effect.promise(() =>
          peal.recycling.resume({
            path: { ruleId },
            headers: { "idempotency-key": "synthetic-sdk-recycling-resume" },
            body: {},
          }),
        );
        assert.strictEqual(recyclingResumed.response?.status, 200);
        assert.strictEqual(recyclingResumed.data?.status, "active");

        const recyclingStopped = yield* Effect.promise(() =>
          peal.recycling.stop({
            path: { ruleId },
            headers: { "idempotency-key": "synthetic-sdk-recycling-stop" },
          }),
        );
        assert.strictEqual(recyclingStopped.response?.status, 200);
        assert.strictEqual(recyclingStopped.data?.status, "ended");
        assert.strictEqual(recyclingStopped.data?.endReason, "stopped");

        // Automated feeds lifecycle through the generated SDK (address validation, create, list, update, move, pause, resume, items, delete).
        const feedPreviewRefused = yield* Effect.promise(() =>
          peal.feeds.preview({
            headers: { "idempotency-key": "synthetic-sdk-feed-preview" },
            body: { address: "http://insecure.example/rss.xml" },
          }),
        );
        assert.strictEqual(feedPreviewRefused.response?.status, 422);

        const feedCreated = yield* Effect.promise(() =>
          peal.feeds.create({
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

        const feedsListed = yield* Effect.promise(() => peal.feeds.list());
        assert.strictEqual(feedsListed.response?.status, 200);
        assert.strictEqual(feedsListed.data?.items.length, 1);

        const feedUpdated = yield* Effect.promise(() =>
          peal.feeds.update({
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
          peal.feeds.move({
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-move" },
            body: { address: "https://receiver.fake.invalid/atom.xml" },
          }),
        );
        assert.strictEqual(feedMoved.response?.status, 200);

        const feedPaused = yield* Effect.promise(() =>
          peal.feeds.pause({
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-pause" },
          }),
        );
        assert.strictEqual(feedPaused.response?.status, 200);
        assert.strictEqual(feedPaused.data?.status, "paused");

        const feedResumed = yield* Effect.promise(() =>
          peal.feeds.resume({
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-resume" },
          }),
        );
        assert.strictEqual(feedResumed.response?.status, 200);
        assert.strictEqual(feedResumed.data?.status, "active");

        const feedItemsRes = yield* Effect.promise(() => peal.feeds.items({ path: { feedId } }));
        assert.strictEqual(feedItemsRes.response?.status, 200);
        assert.isArray(feedItemsRes.data?.items);

        const feedDeleted = yield* Effect.promise(() =>
          peal.feeds.delete({
            path: { feedId },
            headers: { "idempotency-key": "synthetic-sdk-feed-delete" },
          }),
        );
        assert.strictEqual(feedDeleted.response?.status, 204);

        const convsRes = yield* Effect.promise(() => peal.messages.list());
        assert.strictEqual(convsRes.response?.status, 200);
        assert.deepStrictEqual(convsRes.data?.items, []);
        assert.deepStrictEqual(convsRes.data?.partialFailures, []);

        const unreadRes = yield* Effect.promise(() => peal.messages.unreadCount());
        assert.strictEqual(unreadRes.response?.status, 200);
        assert.strictEqual(unreadRes.data?.total, 0);
        assert.deepStrictEqual(unreadRes.data?.bySocialAccount, []);

        const alertsRes = yield* Effect.promise(() => peal.ads.listAlerts());
        assert.strictEqual(alertsRes.response?.status, 200);
        assert.deepStrictEqual(alertsRes.data?.items, []);

        const changesRes = yield* Effect.promise(() => peal.adsCreatives.listStagedChanges());
        assert.strictEqual(changesRes.response?.status, 200);
        assert.deepStrictEqual(changesRes.data?.items, []);

        const reviewsRes = yield* Effect.promise(() => peal.reviews.list());
        assert.strictEqual(reviewsRes.response?.status, 200);
        assert.deepStrictEqual(reviewsRes.data?.items, []);

        const mentionsRes = yield* Effect.promise(() => peal.mentions.list());
        assert.strictEqual(mentionsRes.response?.status, 200);
        assert.deepStrictEqual(mentionsRes.data?.items, []);

        const contactsRes = yield* Effect.promise(() => peal.contacts.list());
        assert.strictEqual(contactsRes.response?.status, 200);
        assert.deepStrictEqual(contactsRes.data?.items, []);

        const fieldsRes = yield* Effect.promise(() => peal.customFields.list());
        assert.strictEqual(fieldsRes.response?.status, 200);
        assert.deepStrictEqual(fieldsRes.data?.items, []);

        const labelsRes = yield* Effect.promise(() =>
          peal.labels.list({ query: { socialAccountId: "synthetic-missing-page" } }),
        );
        assert.strictEqual(labelsRes.response?.status, 404);

        const broadcastsRes = yield* Effect.promise(() => peal.broadcasts.list());
        assert.strictEqual(broadcastsRes.response?.status, 200);
        assert.deepStrictEqual(broadcastsRes.data?.items, []);

        const inboxAnalyticsRes = yield* Effect.promise(() => peal.inboxAnalytics.volume());
        assert.strictEqual(inboxAnalyticsRes.response?.status, 200);
        assert.strictEqual(inboxAnalyticsRes.data?.totals.total, 0);

        // A POST sent without a key gets one from the SDK, read back from the
        // request: sent again under it, the call answers the first post.
        const unkeyedBody = {
          content: { parts: [{ text: "Written through the SDK, keyed by it" }] },
          targets: [{ socialAccountId: "synthetic-account" }],
        };
        const unkeyed = yield* Effect.promise(() =>
          peal.posts.create({ body: unkeyedBody, throwOnError: true }),
        );
        const automaticKey = unkeyed.request.headers.get("idempotency-key");
        assert.isNotNull(automaticKey);
        const replayed = yield* Effect.promise(() =>
          peal.posts.create({
            headers: { "idempotency-key": automaticKey ?? "" },
            body: unkeyedBody,
            throwOnError: true,
          }),
        );
        assert.strictEqual(replayed.data.id, unkeyed.data.id);

        // A bulk import gets no key from the SDK, so its importKey stays its
        // key: the same file sent again under it answers the same import.
        const importBody = {
          csv: 'text,social_accounts,at\n"Imported through the SDK",synthetic-account,2027-06-15T10:00:00Z',
          importKey: "synthetic-sdk-import",
        };
        const firstImport = yield* Effect.promise(() =>
          peal.posts.bulkImport({ body: importBody, throwOnError: true }),
        );
        const secondImport = yield* Effect.promise(() =>
          peal.posts.bulkImport({ body: importBody, throwOnError: true }),
        );
        assert.deepStrictEqual(
          [firstImport, secondImport].map(({ request }) => request.headers.has("idempotency-key")),
          [false, false],
        );
        assert.strictEqual(firstImport.data.dryRun, false);
        assert.strictEqual(secondImport.data.importId, firstImport.data.importId);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
