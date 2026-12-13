import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Headers from "effect/http/Headers";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Hashes from "../Hashes.ts";

/**
 * The HTTP/RPC header the web app sends with its active PostHog session id
 * (`peal-web/src/measurement/session-header.ts`), ONLY after the user has
 * explicitly consented to product measurement. Absent or empty for
 * unconsented sessions and non-browser surfaces.
 */
export const posthogSessionHeader = "x-posthog-session-id";

/**
 * A validated PostHog session id: 8 to 120 characters of URL-safe token
 * characters (`A-Za-z0-9_-`). Rejects whitespace, `@`, `?`, URLs, and
 * control characters so arbitrary strings can never enter spans or events.
 */
export const PostHogSessionId = Schema.String.check(
  Schema.isBetweenLength(8, 120),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/u),
);
export type PostHogSessionId = typeof PostHogSessionId.Type;

/** An OpenTelemetry trace id: exactly 32 lowercase hexadecimal characters. */
export const TraceId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u));
export type TraceId = typeof TraceId.Type;

/**
 * The bounded set of surfaces that originate product events and server
 * telemetry. Used in both PostHog `surface` properties and Axiom span/log
 * `peal.surface` annotations.
 */
export const ProductSurface = Schema.Literals([
  "web",
  "api",
  "cli",
  "mcp",
  "n8n",
  "webhook",
  "cron",
  "internal",
]);
export type ProductSurface = typeof ProductSurface.Type;

const decodeSessionId = Schema.decodeUnknownOption(PostHogSessionId);
const decodeTraceId = Schema.decodeUnknownOption(TraceId);

/**
 * Reads and validates `x-posthog-session-id` from HTTP or RPC headers.
 * Returns `None` when absent, empty, or malformed so unconsented or
 * spoofed values never leak into spans, logs, or PostHog events.
 */
export const parsePostHogSessionId = (headers: Headers.Headers): Option.Option<PostHogSessionId> =>
  Headers.get(headers, posthogSessionHeader).pipe(
    Option.map((raw) => raw.trim()),
    Option.flatMap(decodeSessionId),
  );

/**
 * Reads the active OpenTelemetry `trace_id` from Effect's current span
 * when tracing is active and the span exposes a valid 32-hex trace id.
 */
export const currentTraceId: Effect.Effect<Option.Option<TraceId>> = Effect.currentSpan.pipe(
  Effect.option,
  Effect.map(Option.flatMap((span) => decodeTraceId(span.traceId.toLowerCase()))),
);

/**
 * Maps an audit/transport surface header (`api`, `rpc`, `mcp`, `internal`)
 * and optional user-agent hint into a bounded {@link ProductSurface}.
 * Never stores or inspects raw user-agent strings beyond bounded prefixes.
 */
export const productSurfaceOf = (
  transportSurface: string | undefined,
  options?: { readonly hasSessionCookie?: boolean; readonly userAgent?: string | undefined },
): ProductSurface => {
  if (transportSurface === "mcp") return "mcp";
  if (transportSurface === "api") {
    const ua = options?.userAgent?.toLowerCase() ?? "";
    if (ua.includes("n8n")) return "n8n";
    return "api";
  }
  if (transportSurface === "rpc") {
    if (options?.hasSessionCookie === true) return "web";
    const ua = options?.userAgent?.toLowerCase() ?? "";
    if (ua.includes("peal-cli")) return "cli";
    return "web";
  }
  if (transportSurface === "webhook") return "webhook";
  if (transportSurface === "cron") return "cron";
  if (options?.hasSessionCookie === true) return "web";
  return "internal";
};

/**
 * Fiber-local correlation context propagated across HTTP handlers, Domain
 * RPC middleware, policies, and Billing handlers so server-side PostHog
 * events and Axiom spans/logs share one canonical join spine without
 * threading correlation parameters through every function signature.
 */
export interface CorrelationContext {
  readonly sessionId?: PostHogSessionId;
  readonly surface?: ProductSurface;
  readonly workspaceId?: string;
  readonly billingAccountId?: string;
  readonly plan?: string;
  readonly commandId?: string;
}

export const CurrentCorrelation = Context.Reference<CorrelationContext>(
  "Peal/ProductAnalytics/CurrentCorrelation",
  {
    defaultValue: () => ({}),
  },
);

/**
 * Runs `effect` with merged correlation fields added to the fiber's
 * {@link CurrentCorrelation}. Existing fields stay unless overridden.
 */
export const withCorrelation =
  (patch: CorrelationContext) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(CurrentCorrelation, (current) =>
      effect.pipe(Effect.provideService(CurrentCorrelation, { ...current, ...patch })),
    );

/**
 * Produces a deterministic RFC 4122 UUID v5-shaped string from `seed` so
 * PostHog deduplicates retried cluster policies, domain commands, and
 * Stripe webhook redeliveries 100% by `uuid`.
 */
export const deterministicEventUuid = (seed: string): Effect.Effect<string> =>
  Effect.map(Hashes.sha256(`peal:product-analytics:${seed}`), (bytes) => {
    // Set version 5 (0101) and RFC 4122 variant (10xx) bits.
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Hex.encode(bytes.subarray(0, 16));
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  });

/**
 * Bounded correlation completeness metric for Axiom monitoring:
 * tracks whether outgoing server product events carry a valid `trace_id`
 * and workspace/billing context (strictly low-cardinality `status` label).
 */
export type CorrelationStatus = "complete" | "missing_trace" | "missing_workspace";

export const productAnalyticsCorrelation = Metric.counter("peal.product_analytics.correlation", {
  description: "Server-side product analytics events by correlation spine completeness",
  incremental: true,
});

export const recordCorrelationStatus = (status: CorrelationStatus): Effect.Effect<void> =>
  Metric.update(Metric.withAttributes(productAnalyticsCorrelation, { status }), 1);

/**
 * Builds non-PII Axiom span & log attributes from correlation fields.
 * Only ever attached to traces and structured logs — NEVER metric labels.
 */
export const telemetryAttributesOf = (context: {
  readonly workspaceId?: string | undefined;
  readonly billingAccountId?: string | undefined;
  readonly surface?: string | undefined;
  readonly plan?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly stripeEventId?: string | undefined;
  readonly stripeCustomerId?: string | undefined;
  readonly stripeSubscriptionId?: string | undefined;
}) => {
  const attributes: Record<string, string> = {};
  if (context.workspaceId !== undefined) attributes["peal.workspace_id"] = context.workspaceId;
  if (context.billingAccountId !== undefined)
    attributes["peal.billing_account_id"] = context.billingAccountId;
  if (context.surface !== undefined) attributes["peal.surface"] = context.surface;
  if (context.plan !== undefined) attributes["peal.plan"] = context.plan;
  if (context.sessionId !== undefined) attributes["posthog.session_id"] = context.sessionId;
  if (context.stripeEventId !== undefined) attributes["stripe.event_id"] = context.stripeEventId;
  if (context.stripeCustomerId !== undefined)
    attributes["stripe.customer_id"] = context.stripeCustomerId;
  if (context.stripeSubscriptionId !== undefined)
    attributes["stripe.subscription_id"] = context.stripeSubscriptionId;
  return attributes;
};
