import { monitorEventLoopDelay, PerformanceObserver } from "node:perf_hooks";
import v8 from "node:v8";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Schedule from "effect/Schedule";

/** Incremented once when a server process (Api or runner) starts: spikes reveal crash loops. */
export const processStarts = Metric.counter("peal.process.starts", {
  description: "Count of server process starts",
  incremental: true,
});

/** Seconds since this process started. */
export const processUptime = Metric.gauge("peal.process.uptime", {
  description: "Process uptime in seconds",
});

/** 95th percentile Node.js event-loop delay over the last sampling interval, in milliseconds. */
export const eventLoopLag = Metric.gauge("peal.runtime.eventloop.lag", {
  description: "Node.js event-loop lag p95 in milliseconds",
});

/** V8 heap used divided by configured heap limit (0.0 to 1.0+). */
export const heapUsedRatio = Metric.gauge("peal.runtime.heap.used_ratio", {
  description: "Ratio of V8 used heap size to heap limit",
});

/** V8 heap used in bytes. */
export const heapUsedBytes = Metric.gauge("peal.runtime.heap.used_bytes", {
  description: "V8 used heap size in bytes",
});

/** Node.js garbage collection pause durations in seconds. */
export const gcDuration = Metric.histogram("peal.runtime.gc.duration", {
  description: "Node.js GC pause duration in seconds",
  boundaries: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
});

/**
 * Samples Node.js runtime health (event-loop lag, GC pauses, V8 heap used vs
 * limit, process uptime and starts) on a 30s cadence for the lifetime of the
 * provided scope. Safe to run in both `peal-api` and `peal-runner`.
 */
export const RuntimeMetricsLive = (
  options: { readonly interval?: Duration.Input; readonly heapLimitMiB?: number } = {},
): Layer.Layer<never> =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const startedAt = yield* Clock.currentTimeMillis;
      yield* Metric.update(processStarts, 1);

      const monitor = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const histogram = monitorEventLoopDelay({ resolution: 20 });
          histogram.enable();
          return histogram;
        }),
        (histogram) => Effect.sync(() => histogram.disable()),
      );

      // Observe GC pauses synchronously into a buffer drained every sample tick
      // so the PerformanceObserver callback never allocates Effect fibers.
      const pendingGcSeconds: Array<number> = [];
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (pendingGcSeconds.length < 256) {
                pendingGcSeconds.push(Math.max(0, entry.duration) / 1000);
              }
            }
          });
          observer.observe({ entryTypes: ["gc"] });
          return observer;
        }),
        (observer) => Effect.sync(() => observer.disconnect()),
      );

      const sample = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const stats = v8.getHeapStatistics();
        const limitBytes =
          options.heapLimitMiB !== undefined && options.heapLimitMiB > 0
            ? options.heapLimitMiB * 1024 * 1024
            : stats.heap_size_limit;
        const ratio = limitBytes > 0 ? stats.used_heap_size / limitBytes : 0;
        const p95Ns = Number.isFinite(monitor.percentile(95)) ? monitor.percentile(95) : 0;
        const lagMs = Math.max(0, p95Ns / 1e6);
        monitor.reset();

        const gcBatch = pendingGcSeconds.splice(0, pendingGcSeconds.length);
        yield* Effect.all(
          [
            Metric.update(processUptime, Math.max(0, (now - startedAt) / 1000)),
            Metric.update(eventLoopLag, lagMs),
            Metric.update(heapUsedRatio, ratio),
            Metric.update(heapUsedBytes, stats.used_heap_size),
            ...gcBatch.map((seconds) => Metric.update(gcDuration, seconds)),
          ],
          { concurrency: 1, discard: true },
        );
      });

      yield* sample;
      yield* sample.pipe(
        Effect.repeat(Schedule.spaced(options.interval ?? Duration.seconds(30))),
        Effect.forkScoped,
      );
    }),
  );
