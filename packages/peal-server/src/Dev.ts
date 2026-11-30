import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as Layer from "effect/Layer";
import { servePeal } from "./Http.ts";
import { LocalJobs } from "./Jobs.ts";
import { ProductAnalyticsLive } from "./ProductAnalytics/ProductAnalyticsLive.ts";
import { LocalMail, LocalMailer, pealInMemory } from "./PealLive.ts";
import { Ports } from "./Ports.ts";
import { ProcessTelemetry, UntracedRedirect } from "./Telemetry.ts";

/**
 * `bun run dev`: every model in memory and every route on one port
 * (`PORT`, 8787 by default), in one Bun process, no Docker. State lives as
 * long as the process. The fakes stand in for the platforms, the sites, the
 * ad networks and the receivers of webhooks (`Outside.ts`); the scheduled
 * jobs run in fibers on their schedules (`Jobs.ts`; `POST /test/jobs/<name>`
 * runs one at once with `PEAL_TEST_ROUTES=on`). The media folder's orphan
 * sweep does not run: it needs a bucket and its owner marker, and the
 * local entry's bucket is in memory. With `OTEL_EXPORTER_OTLP_ENDPOINT`
 * set, it exports its traces, metrics and logs there (see Telemetry.ts).
 */
const port = Number(process.env["PORT"] ?? 8787);

const host = pealInMemory({ mail: LocalMail, mailer: LocalMailer });

Layer.mergeAll(servePeal(host), LocalJobs.pipe(Layer.provide(host.jobs))).pipe(
  // Product analytics: off unless `PEAL_POSTHOG_KEY` is set; released after the routes.
  Layer.provideMerge(ProductAnalyticsLive),
  Layer.provide(Ports(`http://localhost:${port}/l/`)),
  Layer.provide(BunHttpServer.layer({ port })),
  Layer.provide(UntracedRedirect),
  Layer.provide(ProcessTelemetry),
  Layer.launch,
  BunRuntime.runMain,
);

declare const process: { readonly env: Readonly<Record<string, string | undefined>> };
