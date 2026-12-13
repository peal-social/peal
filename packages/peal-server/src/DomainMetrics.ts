import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";

/**
 * Bounded platform label set for metrics — never an account handle, hostname,
 * or dynamic user string. Unknown platforms collapse to `"other"`.
 */
const knownPlatforms: ReadonlySet<string> = new Set([
  "x",
  "linkedin",
  "instagram",
  "facebook",
  "threads",
  "bluesky",
  "mastodon",
  "tiktok",
  "youtube",
  "pinterest",
  "snapchat",
  "discord",
  "telegram",
  "slack",
  "whatsapp",
  "wordpress",
  "devto",
  "hashnode",
  "google",
  "meta",
  "fake",
]);

export const boundPlatform = (platform: string | undefined): string => {
  if (platform === undefined) return "other";
  const lower = platform.trim().toLowerCase();
  return knownPlatforms.has(lower) ? lower : "other";
};

/**
 * Active platform name propagated through Fiber context by `PlatformCalls`
 * so `PlatformHttp` can tag outbound HTTP metrics with a bounded `platform`
 * label without ever reading URLs, handles, or tokens.
 */
export const CurrentPlatform = Context.Reference<string>("peal/server/CurrentPlatform", {
  defaultValue: () => "other",
});

// --- Publishing & Platforms ---

export type PublishMetricOutcome =
  | "live"
  | "unknown"
  | "rate_limited"
  | "token_expired"
  | "media_rejected"
  | "bad_request"
  | "unavailable"
  | "error";

export const publishingOutcomes = Metric.counter("peal.publishing.outcomes", {
  description: "Publishing send outcomes by platform and outcome",
  incremental: true,
});

export const publishingRetries = Metric.counter("peal.publishing.retries", {
  description: "Publishing retries and token renewals by platform and kind",
  incremental: true,
});

export const recordPublishOutcome = (
  platform: string,
  outcome: PublishMetricOutcome,
): Effect.Effect<void> =>
  Metric.update(
    Metric.withAttributes(publishingOutcomes, {
      platform: boundPlatform(platform),
      outcome,
    }),
    1,
  );

export const recordPublishRetry = (
  platform: string,
  kind: "resume" | "token_renew",
): Effect.Effect<void> =>
  Metric.update(
    Metric.withAttributes(publishingRetries, {
      platform: boundPlatform(platform),
      kind,
    }),
    1,
  );

export type PlatformHttpStatusClass = "2xx" | "3xx" | "4xx" | "429" | "5xx" | "unsent" | "lost";
export type PlatformHttpOutcome = "ok" | "rate_limited" | "token_refused" | "error";

export const platformHttpRequests = Metric.counter("peal.platform.http.requests", {
  description: "Outbound HTTP requests to social platforms by platform, status class, and outcome",
  incremental: true,
});

export const platformHttpDuration = Metric.histogram("peal.platform.http.duration", {
  description: "Duration of outbound HTTP requests to social platforms in seconds",
  boundaries: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 60],
});

export interface PlatformHttpStatusClassification {
  readonly statusClass: PlatformHttpStatusClass;
  readonly outcome: PlatformHttpOutcome;
}

export const classifyPlatformStatus = (status: number): PlatformHttpStatusClassification => {
  if (status === 429) return { statusClass: "429", outcome: "rate_limited" };
  if (status === 401 || status === 403) return { statusClass: "4xx", outcome: "token_refused" };
  if (status >= 200 && status < 300) return { statusClass: "2xx", outcome: "ok" };
  if (status >= 300 && status < 400) return { statusClass: "3xx", outcome: "ok" };
  if (status >= 400 && status < 500) return { statusClass: "4xx", outcome: "error" };
  return { statusClass: "5xx", outcome: "error" };
};

export const recordPlatformHttp = (input: {
  readonly platform: string;
  readonly statusClass: PlatformHttpStatusClass;
  readonly outcome: PlatformHttpOutcome;
  readonly durationMs: number;
}): Effect.Effect<void> => {
  const platform = boundPlatform(input.platform);
  return Effect.all(
    [
      Metric.update(
        Metric.withAttributes(platformHttpRequests, {
          platform,
          status_class: input.statusClass,
          outcome: input.outcome,
        }),
        1,
      ),
      Metric.update(
        Metric.withAttributes(platformHttpDuration, { platform }),
        Math.max(0, input.durationMs) / 1000,
      ),
    ],
    { concurrency: 1, discard: true },
  );
};

// --- Media (sharp / ffprobe / pdf / S3) ---

export type MediaProbeEngine = "sharp" | "ffprobe" | "pdf";
export type MediaProbeOutcome = "read" | "contradicted" | "failed" | "error";

export const mediaProbeOutcomes = Metric.counter("peal.media.probe.outcomes", {
  description: "Media file probe outcomes by engine and outcome",
  incremental: true,
});

export const mediaProbeDuration = Metric.histogram("peal.media.probe.duration", {
  description: "Media file probe duration in seconds by engine",
  boundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15, 60],
});

export const recordMediaProbe = (
  engine: MediaProbeEngine,
  outcome: MediaProbeOutcome,
  durationMs: number,
): Effect.Effect<void> =>
  Effect.all(
    [
      Metric.update(Metric.withAttributes(mediaProbeOutcomes, { engine, outcome }), 1),
      Metric.update(
        Metric.withAttributes(mediaProbeDuration, { engine }),
        Math.max(0, durationMs) / 1000,
      ),
    ],
    { concurrency: 1, discard: true },
  );

export type MediaS3Op = "open" | "inspect" | "remove" | "abort" | "empty" | "read";

export const mediaS3Outcomes = Metric.counter("peal.media.s3.outcomes", {
  description: "S3 media store operations by op and outcome",
  incremental: true,
});

export const mediaS3Duration = Metric.histogram("peal.media.s3.duration", {
  description: "S3 media store operation duration in seconds by op",
  boundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15],
});

export const recordMediaS3 = (
  op: MediaS3Op,
  outcome: "ok" | "error",
  durationMs: number,
): Effect.Effect<void> =>
  Effect.all(
    [
      Metric.update(Metric.withAttributes(mediaS3Outcomes, { op, outcome }), 1),
      Metric.update(Metric.withAttributes(mediaS3Duration, { op }), Math.max(0, durationMs) / 1000),
    ],
    { concurrency: 1, discard: true },
  );

// --- Billing, Webhooks & Mail ---

export const billingWebhooks = Metric.counter("peal.billing.webhooks", {
  description: "Inbound Stripe webhook deliveries by kind and outcome",
  incremental: true,
});

export const billingWebhookDuration = Metric.histogram("peal.billing.webhook.duration", {
  description: "Inbound Stripe webhook handling duration in seconds",
  boundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15],
});

export const billingMetering = Metric.counter("peal.billing.metering", {
  description: "Outbound Stripe billing meter events by outcome",
  incremental: true,
});

export const billingReconciliationRuns = Metric.counter("peal.billing.reconciliation.runs", {
  description: "Scheduled Stripe-PostHog-Billing reconciliation runs by outcome",
  incremental: true,
});

export const billingReconciliationDrift = Metric.gauge("peal.billing.reconciliation.drift", {
  description: "Latest Stripe-PostHog-Billing reconciliation drift values by kind",
});

export const webhookDeliveries = Metric.counter("peal.webhooks.deliveries", {
  description: "Outbound customer webhook deliveries by outcome",
  incremental: true,
});

export const webhookDeliveryDuration = Metric.histogram("peal.webhooks.delivery.duration", {
  description: "Outbound customer webhook delivery duration in seconds",
  boundaries: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15],
});

export const mailSends = Metric.counter("peal.mail.sends", {
  description: "Outbound email sends by transport (resend/smtp) and outcome",
  incremental: true,
});
