import { describe, expect, it } from "@effect/vitest";
import {
  DisconnectSocialAccount,
  Forbidden,
  ForgetOrganicPostMetrics,
  PostMetricKey,
} from "@peal/domain";
import { OrganicPostMetricSnapshot } from "@peal/shared/Analytics";
import { PostId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { NativePostMetricRow } from "../src/adapters/social/SocialAdapter.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import {
  makeLogCapture,
  makeMetricsSyncHarness,
  makeOrganicPost,
  makePealSpy,
} from "./support/metrics-sync-harness.ts";

describe("W2 — Skip unchanged RecordOrganicPostMetrics commands during metrics sync", () => {
  it.effect(
    "skips all 10 unchanged posts on repeat sweep (10 -> 0 commands), reads WorkspaceOrganicAnalytics once per account, keeps organicPostsSynced, snapshots, and webhooks, and records changed posts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let currentPosts: readonly NativePostMetricRow[] = Array.from(
            { length: 10 },
            (_, index) =>
              makeOrganicPost(`ig_post_${String(index + 1)}`, {
                comments: index + 1,
                impressions: null,
                likes: 20 + index,
                reach: 100 + index,
                saves: 2 + index,
                shares: 1 + index,
                views: 300 + index,
              }),
          );

          const harness = yield* makeMetricsSyncHarness(() => Effect.succeed(currentPosts));
          const accountId = yield* harness.connectSocial("sa_ig_batch", "instagram");
          yield* harness.opStore.saveWebhookEndpoint({
            createdAtIso: "2026-12-25T09:00:00.000Z",
            events: ["analytics.synced"],
            id: "wh_skip_1",
            revoked: false,
            secretCiphertext: "synthetic_encrypted_secret_1",
            url: "https://hooks.skip-unchanged.example/analytics",
            workspaceId: harness.workspaceId,
          });

          const spy = makePealSpy(harness.peal);

          // Sweep 1: brand-new posts -> 10 commands sent, 1 view read
          const summary1 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary1.organicPostsSynced).toBe(10);
          expect(spy.recordedCommands).toHaveLength(10);
          const sweep1ViewReads = spy.organicViewReads();

          const initialWebhookJobs = yield* harness.opStore.claimDueJobs("webhookDelivery", {
            limit: 20,
          });
          expect(initialWebhookJobs).toHaveLength(1);

          // Sweep 2: the same 10 posts -> no commands
          spy.reset();
          const unchangedSummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(unchangedSummary.organicPostsSynced).toBe(10);
          expect(spy.recordedCommands).toHaveLength(0);

          // Only `reach` changes on post 1 -> 1 command, a new snapshot and a webhook
          spy.reset();
          currentPosts = currentPosts.map((post, index) =>
            index === 0 ? { ...post, reach: (post.reach ?? 0) + 50 } : post,
          );
          const summary2 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary2.organicPostsSynced).toBe(10);
          expect(spy.recordedCommands.map((command) => command.externalPostId)).toEqual([
            "ig_post_1",
          ]);
          expect(sweep1ViewReads).toBe(1);
          expect(spy.organicViewReads()).toBe(1);

          const snapsAfterSkip = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: accountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snapsAfterSkip.items).toHaveLength(10);
          const firstSnap = snapsAfterSkip.items.find((item) =>
            item.entityKey.includes(":ig_post_1:"),
          );
          expect(firstSnap).toBeDefined();
          const decodedSnap = yield* Schema.decodeEffect(
            Schema.fromJsonString(OrganicPostMetricSnapshot),
          )(firstSnap?.payloadJson ?? "{}");
          expect(decodedSnap.reach).toBe(150);

          const secondWebhookJobs = yield* harness.opStore.claimDueJobs("webhookDelivery", {
            limit: 20,
          });
          expect(secondWebhookJobs).toHaveLength(1);

          // Sweep 3: 1 post's likes increments by +1 -> only 1 command sent, all 10 counted as synced
          spy.reset();
          currentPosts = currentPosts.map((post, index) =>
            index === 4 ? { ...post, likes: (post.likes ?? 0) + 1 } : post,
          );
          const summary3 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary3.organicPostsSynced).toBe(10);
          expect(spy.recordedCommands).toHaveLength(1);
          expect(spy.recordedCommands[0]?.externalPostId).toBe("ig_post_5");
          expect(spy.recordedCommands[0]?.likes).toBe(25);
          expect(spy.organicViewReads()).toBe(1);

          const viewAfterChange = yield* harness.peal.WorkspaceOrganicAnalytics.get(
            harness.workspaceId,
            { headers: harness.ownerHeaders },
          );
          expect(viewAfterChange?.organicPosts[`${accountId}:ig_post_5`]?.likes).toBe(25);
        }),
      ),
  );

  it.effect(
    "clamps counts before comparing and sends a command when any comparable field differs",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let currentPost = makeOrganicPost("ig_norm_1", {
            clicks: null,
            comments: 4,
            impressions: 0,
            likes: 12,
            saves: 0,
            shares: 2,
            source: "native",
            views: 90,
          });

          const harness = yield* makeMetricsSyncHarness(() => Effect.succeed([currentPost]));
          const accountId = yield* harness.connectSocial("sa_ig_norm", "instagram");
          const spy = makePealSpy(harness.peal);

          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;
          expect(spy.recordedCommands).toHaveLength(1);

          // Fractional and negative inputs that clamp to the same stored counts must skip.
          spy.reset();
          currentPost = makeOrganicPost("ig_norm_1", {
            clicks: null,
            comments: 4.9,
            impressions: -7,
            likes: 12.4,
            saves: 0,
            shares: 2.8,
            source: "native",
            views: 90.2,
          });
          const normSummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(normSummary.organicPostsSynced).toBe(1);
          expect(spy.recordedCommands).toHaveLength(0);

          // Changing any single comparable field must trigger RecordOrganicPostMetrics.
          const mutations: readonly Partial<NativePostMetricRow>[] = [
            { comments: 5 },
            { impressions: 1 },
            { likes: 13 },
            { saves: 1 },
            { shares: 3 },
            { views: 91 },
            { source: "peal" },
            { views: null },
            { views: 0 },
            { clicks: 0 },
            { quotes: 2 },
            { reach: 96 },
            { watchTimeMs: 4000 },
            { caption: "Northstar launch" },
            { permalink: "https://example.test/posts/moved" },
            { publishedAtIso: "2026-12-24T12:00:01.000Z" },
          ];

          for (const mutation of mutations) {
            spy.reset();
            currentPost = { ...currentPost, ...mutation };
            const summary = yield* syncWorkspaceMetricsOnce({
              workspaceId: harness.workspaceId,
            }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
            yield* harness.drain;

            expect(summary.organicPostsSynced).toBe(1);
            expect(spy.recordedCommands).toHaveLength(1);
          }

          // The stored row skips as it is, and never with one field of another value or missing.
          const metricKey = `${accountId}:ig_norm_1`;
          const storedView = yield* harness.peal.WorkspaceOrganicAnalytics.get(
            harness.workspaceId,
            { headers: harness.ownerHeaders },
          );
          const storedRow = storedView?.organicPosts[metricKey];
          if (storedRow === undefined) {
            return yield* Effect.die("The synced post is not listed");
          }
          spy.reset();
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(spy.recordedCommands).toHaveLength(0);

          const { publishedAt: _publishedAt, ...rowWithoutDate } = storedRow;
          const { socialAccountId: _socialAccountId, ...rowWithoutAccount } = storedRow;
          const { externalPostId: _externalPostId, ...rowWithoutExternalId } = storedRow;
          const mismatchedViewRows = [
            { ...storedRow, platform: "threads" as const },
            { ...storedRow, postId: PostId.make("post_existing_1") },
            rowWithoutDate,
            rowWithoutAccount,
            rowWithoutExternalId,
          ];

          for (const row of mismatchedViewRows) {
            const customSpy = makePealSpy(harness.peal, {
              workspaceOrganicAnalyticsGet: () =>
                Effect.succeed({
                  organicPosts: { [metricKey]: row },
                }),
            });
            const summary = yield* syncWorkspaceMetricsOnce({
              workspaceId: harness.workspaceId,
            }).pipe(Effect.provide([harness.sharedLayer, customSpy.layer]));

            expect(summary.organicPostsSynced).toBe(1);
            expect(customSpy.recordedCommands).toHaveLength(1);
          }
        }),
      ),
  );

  it.effect(
    "records a change of clicks alone, down to 0, and skips clicks that did not change",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let currentPost = makeOrganicPost("urn:li:share:101", {
            clicks: 41,
            comments: 9,
            impressions: 2800,
            likes: 110,
            platform: "linkedin",
            reach: 1950,
            saves: null,
            shares: 18,
            views: null,
          });

          const harness = yield* makeMetricsSyncHarness(() => Effect.succeed([currentPost]));
          yield* harness.connectSocial("sa_li_clicks", "linkedin");
          const spy = makePealSpy(harness.peal);

          // Sweep 1: initial record with clicks = 41
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;
          expect(spy.recordedCommands).toHaveLength(1);
          expect(spy.recordedCommands[0]?.clicks).toBe(41);

          // Sweep 2: click-only change (41 -> 42)
          spy.reset();
          currentPost = { ...currentPost, clicks: 42 };
          const summary2 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary2.organicPostsSynced).toBe(1);
          expect(spy.recordedCommands).toHaveLength(1);
          expect(spy.recordedCommands[0]?.clicks).toBe(42);

          // Same clicks -> skipped, now that the list holds them
          spy.reset();
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(spy.recordedCommands).toHaveLength(0);

          // Sweep 3: clicks = 0 is a number like any other
          spy.reset();
          currentPost = { ...currentPost, clicks: 0 };
          const summary3 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary3.organicPostsSynced).toBe(1);
          expect(spy.recordedCommands).toHaveLength(1);
          expect(spy.recordedCommands[0]?.clicks).toBe(0);
        }),
      ),
  );

  it.effect(
    "falls back cleanly and records all posts when WorkspaceOrganicAnalytics.get fails or defects",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const posts = [makeOrganicPost("ig_fallback_1"), makeOrganicPost("ig_fallback_2")];
          const harness = yield* makeMetricsSyncHarness(() => Effect.succeed(posts));
          yield* harness.connectSocial("sa_ig_fallback", "instagram");

          // Sweep 1: populate WorkspaceOrganicAnalytics
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide(harness.sharedLayer));
          yield* harness.drain;

          // Sweep 2: typed view read failure -> warns and falls back to sending all 2 commands
          const typedLogCapture = makeLogCapture();
          const failingSpy = makePealSpy(harness.peal, {
            workspaceOrganicAnalyticsGet: () =>
              Effect.fail(new Forbidden({ reason: "Simulated view read failure" })),
          });
          const summaryFail = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, failingSpy.layer, typedLogCapture.layer]));

          expect(summaryFail.organicPostsSynced).toBe(2);
          expect(failingSpy.recordedCommands).toHaveLength(2);
          expect(
            typedLogCapture.entries.some(
              (entry) =>
                entry.level === "Warn" &&
                entry.annotations["operation"] === "workspace_organic_analytics_get",
            ),
          ).toBe(true);

          // Sweep 3: unexpected defect in view read -> warns and falls back to sending all 2 commands
          const defectLogCapture = makeLogCapture();
          const defectSpy = makePealSpy(harness.peal, {
            workspaceOrganicAnalyticsGet: () => Effect.die(new Error("simulated_view_defect")),
          });
          const summaryDefect = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, defectSpy.layer, defectLogCapture.layer]));

          expect(summaryDefect.organicPostsSynced).toBe(2);
          expect(defectSpy.recordedCommands).toHaveLength(2);
          expect(
            defectLogCapture.entries.some(
              (entry) =>
                entry.level === "Warn" &&
                entry.annotations["operation"] === "workspace_organic_analytics_get" &&
                entry.annotations["errorTag"] === "WorkerDefect",
            ),
          ).toBe(true);
        }),
      ),
  );

  it.effect(
    "records a forgotten post again on the next sweep once absent from WorkspaceOrganicAnalytics",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const post = makeOrganicPost("ig_forgotten_1");
          const harness = yield* makeMetricsSyncHarness(() => Effect.succeed([post]));
          const accountId = yield* harness.connectSocial("sa_ig_forgotten", "instagram");
          const spy = makePealSpy(harness.peal);

          // Sweep 1: record post
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;
          expect(spy.recordedCommands).toHaveLength(1);

          // Sweep 2: unchanged -> skipped
          spy.reset();
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(spy.recordedCommands).toHaveLength(0);

          // Forget post from domain aggregate & view
          const sysHeaders = yield* harness.auth.internalSystemHeaders("skip-unchanged-test");
          const metricKey = PostMetricKey.make(`${accountId}:${post.externalPostId}`);
          yield* harness.peal.ForgetOrganicPostMetrics(
            new ForgetOrganicPostMetrics({
              metricKey,
              workspaceId: harness.workspaceId,
            }),
            { headers: sysHeaders },
          );
          yield* harness.drain;

          const viewAfterForget = yield* harness.peal.WorkspaceOrganicAnalytics.get(
            harness.workspaceId,
            { headers: harness.ownerHeaders },
          );
          expect(viewAfterForget?.organicPosts[metricKey]).toBeUndefined();

          // Sweep 3: absent from view -> recorded again
          spy.reset();
          const summary3 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary3.organicPostsSynced).toBe(1);
          expect(spy.recordedCommands).toHaveLength(1);
          const viewAfterRerecord = yield* harness.peal.WorkspaceOrganicAnalytics.get(
            harness.workspaceId,
            { headers: harness.ownerHeaders },
          );
          expect(viewAfterRerecord?.organicPosts[metricKey]?.likes).toBe(post.likes);
        }),
      ),
  );

  it.effect(
    "does not read WorkspaceOrganicAnalytics when upstream returns 0 posts or when the account disconnects mid-fetch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let disconnectMidFetch = false;
          let disconnectEffect: Effect.Effect<void> = Effect.void;
          let postsToReturn: readonly NativePostMetricRow[] = [];

          const harness = yield* makeMetricsSyncHarness(() =>
            Effect.gen(function* () {
              if (disconnectMidFetch) {
                yield* disconnectEffect;
              }

              return postsToReturn;
            }),
          );
          const accountId = yield* harness.connectSocial("sa_ig_skip_read", "instagram");
          const spy = makePealSpy(harness.peal);

          // 0 posts -> no WorkspaceOrganicAnalytics.get read
          const emptySummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(emptySummary.organicPostsSynced).toBe(0);
          expect(spy.organicViewReads()).toBe(0);
          expect(spy.recordedCommands).toHaveLength(0);

          // Disconnected mid-fetch -> verifySocialConnectionAfterFetch stops before reading WorkspaceOrganicAnalytics
          postsToReturn = [makeOrganicPost("ig_mid_disconnect_1")];
          disconnectMidFetch = true;
          disconnectEffect = Effect.gen(function* () {
            yield* harness.peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({
                socialAccountId: accountId,
                workspaceId: harness.workspaceId,
              }),
              { headers: harness.ownerHeaders },
            );
            yield* harness.vault.deleteCredential(harness.workspaceId, accountId);
            yield* harness.drain;
          }).pipe(Effect.orDie);

          const disconnectedSummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(disconnectedSummary.organicPostsSynced).toBe(0);
          expect(spy.organicViewReads()).toBe(0);
          expect(spy.recordedCommands).toHaveLength(0);
        }),
      ),
  );
});
