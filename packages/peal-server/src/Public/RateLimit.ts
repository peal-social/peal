import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import { RateLimit } from "peal-contract/Authentication";
import { rateCard } from "peal-contract/rate-card";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import type { Actor } from "peal-domain-shared/Actor";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Authenticator } from "../Auth/Authenticator.ts";
import { makeEvent, safeToken, workspaceEnvelope } from "../ProductAnalytics/Catalogue.ts";
import { emitProductEvents } from "../ProductAnalytics/DomainEvents.ts";
import { ProductAnalytics } from "../ProductAnalytics/ProductAnalytics.ts";
import { IdempotencyKeys, replayRuleOf, withIdempotencyGuard } from "./Idempotency.ts";
import { WorkspaceLimits } from "./WorkspaceLimits.ts";

/**
 * The requests each caller sent in each minute, kept where every process
 * of the server counts alike (the index's Postgres, `api.rate_windows`),
 * or in memory in one process. `take` counts one more request in the
 * caller's current minute and answers how many it now holds.
 */
export class RateWindows extends Context.Service<
  RateWindows,
  {
    readonly take: (subject: string, window: Date) => Effect.Effect<number>;
    /**
     * The callers that sent the most in one minute since `since`, the most
     * first, at most `take`: the staff console's rate-limits page.
     */
    readonly busiest: (since: Date, take: number) => Effect.Effect<ReadonlyArray<RateWindow>>;
  }
>()("Peal/Public/RateWindows") {}

/** One caller's requests in one minute. */
export interface RateWindow {
  readonly subject: string;
  readonly window: Date;
  readonly count: number;
}

/** The windows in one process: a fresh, empty map each time it is built. */
export const MemoryRateWindows = Layer.sync(RateWindows, () => {
  const counts = new Map<string, number>();
  return RateWindows.of({
    take: (subject, window) =>
      Effect.sync(() => {
        const key = `${window.toISOString()}\u0000${subject}`;
        const count = (counts.get(key) ?? 0) + 1;
        // Only the current minute counts: earlier ones go as a new one starts.
        if (count === 1)
          for (const old of counts.keys())
            if (!old.startsWith(window.toISOString())) counts.delete(old);
        counts.set(key, count);
        return count;
      }),
    busiest: (since, take) =>
      Effect.sync(() =>
        counts
          .entries()
          .map(([key, count]) => {
            const [at = "", subject = ""] = key.split("\u0000");
            return { subject, window: DateTime.toDateUtc(DateTime.makeUnsafe(at)), count };
          })
          .filter(({ window }) => window.getTime() >= since.getTime())
          .toArray()
          .toSorted((a, b) => b.count - a.count || a.subject.localeCompare(b.subject))
          .slice(0, take),
      ),
  });
});

/** `PEAL_API_REQUESTS_PER_MINUTE`: what each key and each application may send a minute (600). */
export const requestsPerMinuteConfig = Config.Int("PEAL_API_REQUESTS_PER_MINUTE").pipe(
  Config.withDefault(600),
);

/** Requests refused for the rate limit, by the kind of caller. Never the caller. */
export const rateLimited = Metric.counter("peal.api.rate_limited", {
  description: "Public API requests refused for the rate limit",
  incremental: true,
});

/**
 * Who a request counts against: its key, or its OAuth application for the
 * person it acts for. A browser's session and the web app's agent count
 * nothing, as the docs say.
 */
export const subjectOf = (actor: Actor): string | undefined => {
  const via = actor._tag === "Member" || actor._tag === "Person" ? actor.via : undefined;
  if (via?._tag === "ApiKey" || via?._tag === "PartnerKey") return `key:${via.keyId}`;
  if (via?._tag === "OAuth" && "userId" in actor) return `app:${via.clientId}:${actor.userId}`;
  return undefined;
};

/** The start of the minute an instant falls in. */
export const windowOf = (now: number): Date =>
  DateTime.toDateUtc(DateTime.makeUnsafe(now - (now % 60_000)));

/** How long the limit of a workspace is kept before billing is read again. */
const limitTtl = 60_000;

/** Where a caller stands in its current minute, once one more request is counted. */
export interface Standing {
  readonly limit: number;
  readonly count: number;
  /** Seconds until the minute ends. */
  readonly reset: number;
}

/** The headers that tell a caller where it stands (`RateLimit-Limit`, `-Remaining`, `-Reset`). */
export const standingHeaders = ({ limit, count, reset }: Standing): Record<string, string> => ({
  "ratelimit-limit": String(limit),
  "ratelimit-remaining": String(Math.max(0, limit - count)),
  "ratelimit-reset": String(reset),
});

/**
 * Counts one request of an actor against its limit, per key and per
 * application: the workspace's own where staff set one (`WorkspaceLimits`),
 * else `PEAL_API_REQUESTS_PER_MINUTE` a minute, or the rate card's figure
 * for a billing account without a payment method (its standing `free`)
 * where the server bills. A limit is read again after a minute. Minutes
 * are the `Clock`'s, so a test sets where its requests fall in one. `None` for
 * an actor that counts nothing (a browser's session, the web app's agent,
 * staff, the server). Past the limit, the refusal is counted in
 * `peal.api.rate_limited`.
 */
export class RateCounter extends Context.Service<
  RateCounter,
  { readonly count: (actor: Actor) => Effect.Effect<Option.Option<Standing>> }
>()("Peal/Public/RateCounter") {}

export const RateCounterLive = Layer.effect(
  RateCounter,
  Effect.gen(function* () {
    const windows = yield* RateWindows;
    const billing = yield* BillingInternalApi.Client;
    const perMinute = yield* requestsPerMinuteConfig;
    const workspaceLimits = yield* WorkspaceLimits;
    const analytics = yield* Effect.serviceOption(ProductAnalytics);
    const limits = new Map<string, { readonly limit: number; readonly until: number }>();

    const limitOf = (workspaceId: WorkspaceId | undefined, now: number) =>
      Effect.gen(function* () {
        if (workspaceId === undefined) return perMinute;
        const kept = limits.get(workspaceId);
        if (kept !== undefined && kept.until > now) return kept.limit;
        // The workspace's own, as staff set it, takes the server's place.
        const own = yield* workspaceLimits.get(workspaceId);
        if (Option.isSome(own)) {
          limits.set(workspaceId, { limit: own.value.perMinute, until: now + limitTtl });
          return own.value.perMinute;
        }
        const read = yield* billing.Limits({ workspaceId, socialAccounts: 0 }).pipe(Effect.option);
        const free =
          read._tag === "Some" && read.value.standing === "free" && !read.value.limitOverride;
        const limit = free
          ? Math.min(perMinute, rateCard.apiRequestsPerMinute.withoutPaymentMethod)
          : perMinute;
        if (limits.size > 10_000) limits.clear();
        limits.set(workspaceId, { limit, until: now + limitTtl });
        return limit;
      });

    return RateCounter.of({
      count: (actor) =>
        Effect.gen(function* () {
          const subject = subjectOf(actor);
          if (subject === undefined) return Option.none();
          const now = yield* Clock.currentTimeMillis;
          const window = windowOf(now);
          const workspaceId = actor._tag === "Member" ? actor.workspaceId : undefined;
          const limit = yield* limitOf(workspaceId, now);
          const count = yield* windows.take(subject, window);
          const reset = Math.ceil((window.getTime() + 60_000 - now) / 1000);
          if (count > limit) {
            const actorKind = subject.split(":")[0] ?? "unknown";
            yield* Metric.update(Metric.withAttributes(rateLimited, { kind: actorKind }), 1);
            if (Option.isSome(analytics) && analytics.value.enabled && workspaceId !== undefined) {
              const event = makeEvent(
                "rate_limit_hit",
                workspaceEnvelope({
                  workspaceId,
                  distinctId:
                    actor._tag === "Member" && actor.via?._tag === "OAuth"
                      ? actor.userId
                      : undefined,
                }),
                { actor_kind: safeToken(actorKind), limit, reason: "rate_limited" },
              );
              yield* emitProductEvents([event]).pipe(
                Effect.provideService(ProductAnalytics, analytics.value),
              );
            }
          }
          return Option.some({ limit, count, reset });
        }),
    });
  }),
);

/**
 * The public API's rate limit (`RateLimit`), by {@link RateCounter}.
 * Counted after the credential is read; a request without one is the
 * session's to refuse, and counts nothing. Each answer says where the
 * caller stands; past the limit, `RateLimited` (429). The Domain protocol
 * and MCP count on the same windows (`ProtocolRateLimit`).
 */
export const RateLimitLive = Layer.effect(
  RateLimit,
  Effect.gen(function* () {
    const authenticator = yield* Authenticator;
    const counter = yield* RateCounter;
    const idempotencyKeys = yield* IdempotencyKeys;
    return (httpEffect, { endpoint, group }) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        // A write is judged as one here, as the endpoint would (a browser
        // session must name a trusted origin), so a kept answer goes back
        // only to a request the endpoint itself would take.
        let actor = yield* authenticator
          .authenticate(request.headers, {
            write: request.method !== "GET" && request.method !== "HEAD",
          })
          .pipe(Effect.option);
        // Partner-level routes (`/api/v1/partner/workspaces`) authenticate a partner key without
        // naming a customer workspace; count and idempotency-guard them under the partner's key.
        if (actor._tag === "None" && group.identifier === "partnerWorkspaces") {
          actor = yield* authenticator.partnerKey(request.headers).pipe(
            Effect.map((caller): Actor => ({
              _tag: "Member",
              userId: caller.makerId,
              workspaceId: caller.partnerId,
              permissions: caller.permissions,
              via: { _tag: "PartnerKey", keyId: caller.keyId, partnerId: caller.partnerId },
            })),
            Effect.option,
          );
        }
        if (actor._tag === "None") return yield* httpEffect;
        const standing = yield* counter.count(actor.value);
        if (Option.isSome(standing) && standing.value.count > standing.value.limit) {
          return HttpServerResponse.jsonUnsafe(
            {
              _tag: "RateLimited",
              limit: standing.value.limit,
              retryAfterSeconds: standing.value.reset,
            },
            {
              status: 429,
              headers: {
                "retry-after": String(standing.value.reset),
                ...standingHeaders(standing.value),
              },
            },
          );
        }
        const route = yield* HttpRouter.RouteContext;
        const response = yield* withIdempotencyGuard(
          idempotencyKeys,
          actor.value,
          request,
          {
            method: endpoint.method,
            path: endpoint.path,
            params: route.params,
            rule: replayRuleOf(endpoint, group),
          },
          httpEffect,
        );
        return Option.isSome(standing)
          ? HttpServerResponse.setHeaders(response, standingHeaders(standing.value))
          : response;
      });
  }),
).pipe(Layer.provide(RateCounterLive));
