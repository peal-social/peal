import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Cookies from "effect/http/Cookies";
import type { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import { retentionPeriods } from "peal-contract/data-processing";
import { Replay, type ReplayRule } from "peal-contract/Replay";
import type { Actor } from "peal-domain-shared/Actor";
import { dateAt } from "../Dates.ts";
import * as Hashes from "../Hashes.ts";
import { randomUuid } from "../RandomIds.ts";
import { canonical } from "./Domain.ts";

/**
 * How long a request in flight holds its key without news: 60 seconds.
 * The guard renews it every {@link leaseRenewMs} while the request runs,
 * so it lapses when the process that runs the request is gone, or one
 * lease after the request was cut off before its answer.
 */
export const pendingLeaseMs = 60_000;

/** How often a running request renews its lease: 20 seconds, a third of it. */
export const leaseRenewMs = 20_000;

/**
 * How long a finished request's record is kept: the registry's
 * `apiIdempotencyRecord` (30 days, as long as the domain's own receipts),
 * so another payload under the key is refused for that long, then the
 * hourly purge deletes it (`Jobs.ts`, `idempotencyPurge`). Decision
 * commands and store-backed writes compare no payload of their own: this
 * record is what refuses one.
 */
export const completedRetentionMs =
  retentionPeriods.apiIdempotencyRecord.days * 24 * 60 * 60 * 1000;

/**
 * How long a finished request's answer is given back: the registry's
 * `apiIdempotency` (24 hours). The hourly purge then removes the answer and
 * keeps the record; the same request after that runs again.
 */
export const answerRetentionMs = retentionPeriods.apiIdempotency.hours * 60 * 60 * 1000;

/** The largest answer body kept to give back: 256 KiB. A larger answer is not kept, and a repeat runs again. */
export const maxStoredBodyBytes = 256 * 1024;

/** The header of an answer given back from an earlier request under the same key. */
export const replayHeader = "peal-idempotent-replay";

/** What `IdempotencyKeyInUse` tells the caller to wait, in seconds. */
export const inUseRetryAfterSeconds = 2;

/**
 * The answer of a request that succeeded, kept to give back to the same
 * request sent again under its key: its status, body and content type, and
 * a digest of who sent it (`principalOf`), since it is given back only to
 * the same credential with the same permissions.
 */
export interface StoredAnswer {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
  readonly principal: string;
}

/** Outcome of claiming an `Idempotency-Key` slot for a canonicalized request fingerprint. */
export type IdempotencyClaim =
  | { readonly _tag: "Claimed"; readonly token: string }
  /** The same request is still running elsewhere. */
  | { readonly _tag: "InFlight" }
  /** The same request finished: its answer, when one was kept. */
  | { readonly _tag: "Completed"; readonly answer: StoredAnswer | undefined }
  | { readonly _tag: "Conflict" };

/**
 * Durable store of `Idempotency-Key` records for public API mutations
 * (`api.idempotency_keys` on Postgres, or in memory in tests): the
 * request's fingerprint, whether it is running or finished, and a
 * finished request's answer.
 *
 * - `claim` takes a free (or expired) slot for a request, or says what holds it.
 * - `renew` keeps a running request's slot while it runs.
 * - `complete` marks it finished, with the answer to keep, if any.
 * - `release` frees a running request's slot, so a failed request never poisons the key.
 * - `purge` deletes what expired, and removes answers past their 24 hours;
 *   `removeWorkspace` deletes a workspace's records.
 *
 * Every write that names a `token` acts only on the claim that drew it.
 */
export class IdempotencyKeys extends Context.Service<
  IdempotencyKeys,
  {
    readonly claim: (input: {
      readonly scopeKey: string;
      readonly requestHash: string;
      readonly workspaceId: string;
      readonly now: Date;
      readonly pendingUntil: Date;
    }) => Effect.Effect<IdempotencyClaim>;
    readonly renew: (scopeKey: string, token: string, pendingUntil: Date) => Effect.Effect<void>;
    readonly complete: (
      scopeKey: string,
      token: string,
      completedUntil: Date,
      answer: StoredAnswer | undefined,
      answerUntil: Date,
    ) => Effect.Effect<void>;
    readonly release: (scopeKey: string, token: string) => Effect.Effect<void>;
    /**
     * Deletes every record expired at `now`, and those from before records
     * named their workspace (which `removeWorkspace` cannot find), removes
     * every answer past its time, and says how many records went.
     */
    readonly purge: (now: Date) => Effect.Effect<number>;
    readonly removeWorkspace: (workspaceId: string) => Effect.Effect<void>;
  }
>()("Peal/Public/IdempotencyKeys") {}

interface MemoryRecord {
  readonly requestHash: string;
  readonly workspaceId: string;
  readonly status: "pending" | "completed";
  readonly token: string;
  readonly expiresAt: number;
  readonly answer: StoredAnswer | undefined;
  readonly answerExpiresAt: number;
}

/** In-memory {@link IdempotencyKeys} for tests and local runs. */
export const MemoryIdempotencyKeys = Layer.sync(IdempotencyKeys, () => {
  const records = new Map<string, MemoryRecord>();
  return IdempotencyKeys.of({
    claim: ({ scopeKey, requestHash, workspaceId, now, pendingUntil }) =>
      // The token is drawn first, so the check and the write below run as one step.
      Effect.flatMap(randomUuid, (token) =>
        Effect.sync(() => {
          const existing = records.get(scopeKey);
          if (existing !== undefined && existing.expiresAt > now.getTime()) {
            if (existing.requestHash !== requestHash) return { _tag: "Conflict" } as const;
            return existing.status === "completed"
              ? ({
                  _tag: "Completed",
                  answer: existing.answerExpiresAt > now.getTime() ? existing.answer : undefined,
                } as const)
              : ({ _tag: "InFlight" } as const);
          }
          records.set(scopeKey, {
            requestHash,
            workspaceId,
            status: "pending",
            token,
            expiresAt: pendingUntil.getTime(),
            answer: undefined,
            answerExpiresAt: 0,
          });
          return { _tag: "Claimed", token } as const;
        }),
      ),
    renew: (scopeKey, token, pendingUntil) =>
      Effect.sync(() => {
        const existing = records.get(scopeKey);
        if (existing?.token === token && existing.status === "pending") {
          records.set(scopeKey, { ...existing, expiresAt: pendingUntil.getTime() });
        }
      }),
    complete: (scopeKey, token, completedUntil, answer, answerUntil) =>
      Effect.sync(() => {
        const existing = records.get(scopeKey);
        if (existing?.token === token && existing.status === "pending") {
          records.set(scopeKey, {
            ...existing,
            status: "completed",
            expiresAt: completedUntil.getTime(),
            answer,
            answerExpiresAt: answer === undefined ? 0 : answerUntil.getTime(),
          });
        }
      }),
    release: (scopeKey, token) =>
      Effect.sync(() => {
        const existing = records.get(scopeKey);
        if (existing?.token === token && existing.status === "pending") {
          records.delete(scopeKey);
        }
      }),
    purge: (now) =>
      Effect.sync(() => {
        let removed = 0;
        for (const [scopeKey, record] of records) {
          if (record.expiresAt <= now.getTime()) {
            records.delete(scopeKey);
            removed += 1;
          } else if (record.answer !== undefined && record.answerExpiresAt <= now.getTime()) {
            records.set(scopeKey, { ...record, answer: undefined, answerExpiresAt: 0 });
          }
        }
        return removed;
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [scopeKey, record] of records) {
          if (record.workspaceId === workspaceId) records.delete(scopeKey);
        }
      }),
  });
});

const sha256 = (...parts: ReadonlyArray<string>): Effect.Effect<string> =>
  Hashes.sha256Hex(parts.join("\u0000"));

const canonicalQuery = (params: URLSearchParams): string =>
  canonical(
    [...params.entries()].toSorted(([k1, v1], [k2, v2]) =>
      k1 === k2 ? v1.localeCompare(v2) : k1.localeCompare(k2),
    ),
  );

const isMutatingMethod = (method: string): boolean =>
  method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";

/**
 * The endpoint the router matched for a request, as the guard needs it:
 * its method and path template (`/api/v1/webhooks/:webhookId`), the path
 * parameters the router decoded, and its {@link ReplayRule}. The guard
 * keys its record on these, never on the URL as sent, so every spelling
 * the router accepts for one route (another case, a doubled slash, an
 * escaped letter) shares one record and one rule.
 */
export interface GuardedRoute {
  readonly method: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly rule: ReplayRule | undefined;
}

/** The rule an endpoint of `group` carries, or `undefined` for one that gives its first answer back. */
export const replayRuleOf = (
  endpoint: HttpApiEndpoint.Top,
  group: HttpApiGroup.Top,
): ReplayRule | undefined => {
  const exception = Context.getOption(
    Context.merge(group.annotations, endpoint.annotations),
    Replay,
  );
  return exception._tag === "Some" ? exception.value.rule : undefined;
};

// POST routes that support a read-only `validateOnly: true` preview flag in their JSON request body.
const validateOnlyPaths = new Set([
  "/api/v1/ads/boost",
  "/api/v1/ads/create",
  "/api/v1/ads/messaging",
  "/api/v1/ads/call",
]);

interface ParsedBody {
  readonly canonicalBody: string;
  readonly isValidateOnly: boolean;
}

const parseRequestBody = (raw: string): ParsedBody => {
  const trimmed = raw.trim();
  if (trimmed === "") return { canonicalBody: "", isValidateOnly: false };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const isValidateOnly = Predicate.isObject(parsed) && parsed["validateOnly"] === true;
    return { canonicalBody: canonical(parsed), isValidateOnly };
  } catch {
    return { canonicalBody: raw, isValidateOnly: false };
  }
};

/**
 * Who sent a request, as far as the answer it may be given goes: the
 * member, the credential they came with, and the permissions it holds,
 * as a digest. A kept answer is given back only to the same principal:
 * another member, another key, or the same one with other permissions
 * runs the request, and the endpoint judges it.
 */
export const principalOf = (
  actor: Extract<Actor, { readonly _tag: "Member" }>,
): Effect.Effect<string> =>
  sha256(
    canonical({
      userId: actor.userId,
      via: actor.via ?? null,
      permissions: actor.permissions.toSorted(),
    }),
  );

const isSuccess = (response: HttpServerResponse.HttpServerResponse): boolean =>
  response.status >= 200 && response.status < 300;

const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * What to keep of a successful answer, or `undefined` to keep none: a JSON
 * or text body of at most {@link maxStoredBodyBytes}, or none, with no
 * cookie. An answer kept for an endpoint that holds a secret never gets
 * here: those keep none (`runsAgain`).
 */
const storable = (
  response: HttpServerResponse.HttpServerResponse,
  principal: string,
): StoredAnswer | undefined => {
  if (!Cookies.isEmpty(response.cookies)) return undefined;
  const { body } = response;
  if (body._tag === "Empty") {
    return { status: response.status, contentType: "", body: "", principal };
  }
  if (body._tag !== "Uint8Array") return undefined;
  const type = body.contentType.toLowerCase();
  if (!(type.startsWith("application/json") || type.startsWith("text/"))) return undefined;
  if (body.contentLength > maxStoredBodyBytes) return undefined;
  try {
    const text = body.text ?? decoder.decode(body.body);
    // Postgres keeps no U+0000 in a jsonb string: such an answer is not kept.
    if (text.includes("\u0000")) return undefined;
    return { status: response.status, contentType: body.contentType, body: text, principal };
  } catch {
    return undefined;
  }
};

/** The kept answer, given back, marked as such. */
const replayed = (answer: StoredAnswer): HttpServerResponse.HttpServerResponse =>
  answer.contentType === ""
    ? HttpServerResponse.empty({ status: answer.status, headers: { [replayHeader]: "true" } })
    : HttpServerResponse.text(answer.body, {
        status: answer.status,
        contentType: answer.contentType,
        headers: { [replayHeader]: "true" },
      });

/**
 * Runs a request that changes something under its `Idempotency-Key`, once:
 *
 * - The guard keeps a record per workspace, matched route (method, path
 *   template and path parameters) and key, with the request's fingerprint
 *   (its query and canonical JSON body), for {@link completedRetentionMs}.
 * - The same request again, once the first succeeded (2xx) less than
 *   {@link answerRetentionMs} ago, gets the first answer back, with
 *   {@link replayHeader}, and the endpoint does not run, if the answer was
 *   kept and the caller is the same principal (`principalOf`). Otherwise
 *   (an answer too large, none kept for the endpoint, another caller, an
 *   answer past its time) the endpoint runs again.
 * - The same request while the first still runs: `409
 *   IdempotencyKeyInUse`, with `Retry-After`. The first renews its lease
 *   every {@link leaseRenewMs} while it runs; a renewal that fails is tried
 *   again at the next tick.
 * - Another payload under the key: `409 IdempotencyKeyReused`.
 * - A request that fails or answers other than 2xx frees the key: the same
 *   request then runs as new.
 * - A request interrupted before its answer (the client closed the
 *   connection, its timer fired, the server is stopping) may already have
 *   acted, so it keeps the key in use for {@link pendingLeaseMs} from the
 *   interruption, then lets it lapse: the same request meanwhile gets `409
 *   IdempotencyKeyInUse`, and runs as new after.
 * - The record's own writes never change the endpoint's answer: a store
 *   that fails to record it is logged, and the caller gets what the
 *   endpoint answered.
 *
 * Skips read-only methods, missing or over-long keys, callers who are not
 * members of a workspace, multipart bodies, `validateOnly: true` previews
 * on the ads endpoints that take them, and the endpoints the contract
 * marks `unguarded`. An endpoint marked `runsAgain` is guarded, but keeps
 * no answer.
 */
export const withIdempotencyGuard = <E, R>(
  store: IdempotencyKeys["Service"],
  actor: Actor,
  request: HttpServerRequest,
  route: GuardedRoute,
  httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, E, R> =>
  Effect.gen(function* () {
    if (actor._tag !== "Member" || !isMutatingMethod(request.method)) {
      return yield* httpEffect;
    }
    const key = request.headers["idempotency-key"];
    if (key === undefined || key.length === 0 || key.length > 255) {
      return yield* httpEffect;
    }
    const contentType = request.headers["content-type"]?.toLowerCase() ?? "";
    if (contentType.includes("multipart/form-data")) {
      return yield* httpEffect;
    }
    if (route.rule === "unguarded") {
      return yield* httpEffect;
    }
    const bodyResult = yield* Effect.result(request.text);
    if (bodyResult._tag === "Failure") {
      return yield* httpEffect;
    }
    const { canonicalBody, isValidateOnly } = parseRequestBody(bodyResult.success);
    if (route.method === "POST" && validateOnlyPaths.has(route.path) && isValidateOnly) {
      return yield* httpEffect;
    }

    const url = new URL(request.url, "http://localhost");
    const params = canonical(
      Object.entries(route.params)
        .map(([name, value]) => [name, value ?? null])
        .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
    );
    const scopeKey = yield* sha256(actor.workspaceId, route.method, route.path, params, key);
    const requestHash = yield* sha256(canonicalQuery(url.searchParams), canonicalBody);
    const principal = yield* principalOf(actor);
    const keepsAnswer = route.rule === undefined;

    /** The record's own write, which never takes the endpoint's answer away. */
    const bookkeeping = (write: Effect.Effect<void>) =>
      write.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("The idempotency record could not be written", cause),
        ),
      );

    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const claim = yield* store.claim({
          scopeKey,
          requestHash,
          workspaceId: actor.workspaceId,
          now: dateAt(nowMs),
          pendingUntil: dateAt(nowMs + pendingLeaseMs),
        });
        return yield* Match.valueTags(claim, {
          Conflict: () =>
            Effect.succeed(
              HttpServerResponse.jsonUnsafe({ _tag: "IdempotencyKeyReused" }, { status: 409 }),
            ),
          InFlight: () =>
            Effect.succeed(
              HttpServerResponse.jsonUnsafe(
                { _tag: "IdempotencyKeyInUse", retryAfterSeconds: inUseRetryAfterSeconds },
                { status: 409, headers: { "retry-after": String(inUseRetryAfterSeconds) } },
              ),
            ),
          Completed: ({ answer }) =>
            keepsAnswer && answer !== undefined && answer.principal === principal
              ? Effect.annotateCurrentSpan("peal.idempotent_replay", true).pipe(
                  Effect.andThen(
                    Effect.logDebug("Answered from an earlier request under the same key"),
                  ),
                  Effect.as(replayed(answer)),
                )
              : restore(httpEffect),
          Claimed: ({ token }) =>
            Effect.forkChild(
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((now) => store.renew(scopeKey, token, dateAt(now + pendingLeaseMs))),
                Effect.catchCause((cause) =>
                  Effect.logWarning("An idempotency lease could not be renewed", cause),
                ),
                Effect.delay(leaseRenewMs),
                Effect.repeat(Schedule.forever),
              ),
            ).pipe(
              Effect.flatMap((renewing) =>
                // `onExit` runs this even when the request is interrupted, and
                // uninterruptibly: only the endpoint itself is restored.
                restore(httpEffect).pipe(
                  Effect.onExit((exit) => {
                    if (Exit.isSuccess(exit) && isSuccess(exit.value)) {
                      return Fiber.interrupt(renewing).pipe(
                        Effect.andThen(
                          bookkeeping(
                            Effect.flatMap(Clock.currentTimeMillis, (doneMs) =>
                              store.complete(
                                scopeKey,
                                token,
                                dateAt(doneMs + completedRetentionMs),
                                keepsAnswer ? storable(exit.value, principal) : undefined,
                                dateAt(doneMs + answerRetentionMs),
                              ),
                            ),
                          ),
                        ),
                      );
                    }
                    const cleanup = Exit.hasInterrupts(exit)
                      ? // Cut off mid-run, its effects unknown: the key stays held one lease, then lapses.
                        Effect.flatMap(Clock.currentTimeMillis, (cutMs) =>
                          store.renew(scopeKey, token, dateAt(cutMs + pendingLeaseMs)),
                        )
                      : store.release(scopeKey, token);
                    return Fiber.interrupt(renewing).pipe(Effect.andThen(bookkeeping(cleanup)));
                  }),
                ),
              ),
            ),
        });
      }),
    );
  });
