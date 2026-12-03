import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import {
  boundPlatform,
  classifyPlatformStatus,
  mediaProbeOutcomes,
  mediaS3Outcomes,
  platformHttpRequests,
  publishingOutcomes,
  publishingRetries,
  recordMediaProbe,
  recordMediaS3,
  recordPlatformHttp,
  recordPublishOutcome,
  recordPublishRetry,
} from "../src/DomainMetrics.ts";
import { allCronNames, cronRuns, initCronMetrics, recordCronRun } from "../src/Jobs.ts";
import {
  eventLoopLag,
  heapUsedBytes,
  heapUsedRatio,
  processStarts,
  processUptime,
  RuntimeMetricsLive,
} from "../src/RuntimeMetrics.ts";

describe("DomainMetrics", () => {
  it("bounds platform labels to known platforms and collapses handles or arbitrary strings", () => {
    assert.strictEqual(boundPlatform("X"), "x");
    assert.strictEqual(boundPlatform("linkedin"), "linkedin");
    assert.strictEqual(boundPlatform("  bluesky "), "bluesky");
    assert.strictEqual(boundPlatform("@alice.bsky.social"), "other");
    assert.strictEqual(boundPlatform("https://mastodon.example/@bob"), "other");
    assert.strictEqual(boundPlatform(undefined), "other");
  });

  it("classifies platform HTTP status codes into bounded classes and outcomes", () => {
    assert.deepStrictEqual(classifyPlatformStatus(200), { statusClass: "2xx", outcome: "ok" });
    assert.deepStrictEqual(classifyPlatformStatus(302), { statusClass: "3xx", outcome: "ok" });
    assert.deepStrictEqual(classifyPlatformStatus(401), {
      statusClass: "4xx",
      outcome: "token_refused",
    });
    assert.deepStrictEqual(classifyPlatformStatus(403), {
      statusClass: "4xx",
      outcome: "token_refused",
    });
    assert.deepStrictEqual(classifyPlatformStatus(429), {
      statusClass: "429",
      outcome: "rate_limited",
    });
    assert.deepStrictEqual(classifyPlatformStatus(400), { statusClass: "4xx", outcome: "error" });
    assert.deepStrictEqual(classifyPlatformStatus(503), { statusClass: "5xx", outcome: "error" });
  });

  it.effect(
    "records publishing, platform HTTP, media probe, and S3 metrics with bounded labels",
    () =>
      Effect.gen(function* () {
        const beforePublish = yield* Metric.value(
          Metric.withAttributes(publishingOutcomes, { platform: "mastodon", outcome: "live" }),
        );
        const beforeRetry = yield* Metric.value(
          Metric.withAttributes(publishingRetries, { platform: "mastodon", kind: "resume" }),
        );
        const beforeHttp = yield* Metric.value(
          Metric.withAttributes(platformHttpRequests, {
            platform: "other",
            status_class: "429",
            outcome: "rate_limited",
          }),
        );
        const beforeProbe = yield* Metric.value(
          Metric.withAttributes(mediaProbeOutcomes, { engine: "sharp", outcome: "read" }),
        );
        const beforeS3 = yield* Metric.value(
          Metric.withAttributes(mediaS3Outcomes, { op: "open", outcome: "ok" }),
        );

        yield* recordPublishOutcome("mastodon", "live");
        yield* recordPublishRetry("mastodon", "resume");
        yield* recordPlatformHttp({
          platform: "@user.handle",
          statusClass: "429",
          outcome: "rate_limited",
          durationMs: 120,
        });
        yield* recordMediaProbe("sharp", "read", 42);
        yield* recordMediaS3("open", "ok", 18);

        const afterPublish = yield* Metric.value(
          Metric.withAttributes(publishingOutcomes, { platform: "mastodon", outcome: "live" }),
        );
        const afterRetry = yield* Metric.value(
          Metric.withAttributes(publishingRetries, { platform: "mastodon", kind: "resume" }),
        );
        const afterHttp = yield* Metric.value(
          Metric.withAttributes(platformHttpRequests, {
            platform: "other",
            status_class: "429",
            outcome: "rate_limited",
          }),
        );
        const afterProbe = yield* Metric.value(
          Metric.withAttributes(mediaProbeOutcomes, { engine: "sharp", outcome: "read" }),
        );
        const afterS3 = yield* Metric.value(
          Metric.withAttributes(mediaS3Outcomes, { op: "open", outcome: "ok" }),
        );

        assert.strictEqual(afterPublish.count - beforePublish.count, 1);
        assert.strictEqual(afterRetry.count - beforeRetry.count, 1);
        assert.strictEqual(afterHttp.count - beforeHttp.count, 1);
        assert.strictEqual(afterProbe.count - beforeProbe.count, 1);
        assert.strictEqual(afterS3.count - beforeS3.count, 1);
      }),
  );

  it.effect("seeds and increments cron metrics including mediaOrphanSweep", () =>
    Effect.gen(function* () {
      assert.isTrue(allCronNames.includes("mediaOrphanSweep"));
      yield* initCronMetrics;
      const before = yield* Metric.value(
        Metric.withAttributes(cronRuns, { cron: "mediaOrphanSweep", outcome: "ok" }),
      );
      yield* recordCronRun("mediaOrphanSweep", "ok", 250);
      const after = yield* Metric.value(
        Metric.withAttributes(cronRuns, { cron: "mediaOrphanSweep", outcome: "ok" }),
      );
      assert.strictEqual(after.count - before.count, 1);
    }),
  );

  it.effect("samples Node runtime metrics once on startup", () =>
    Effect.gen(function* () {
      const startsBefore = yield* Metric.value(processStarts);
      yield* RuntimeMetricsLive({ interval: Duration.minutes(10), heapLimitMiB: 512 }).pipe(
        Layer.build,
        Effect.scoped,
      );
      const startsAfter = yield* Metric.value(processStarts);
      const uptime = yield* Metric.value(processUptime);
      const lag = yield* Metric.value(eventLoopLag);
      const ratio = yield* Metric.value(heapUsedRatio);
      const bytes = yield* Metric.value(heapUsedBytes);

      assert.strictEqual(startsAfter.count - startsBefore.count, 1);
      assert.isAtLeast(uptime.value, 0);
      assert.isAtLeast(lag.value, 0);
      assert.isAbove(bytes.value, 0);
      assert.isAbove(ratio.value, 0);
    }),
  );
});
