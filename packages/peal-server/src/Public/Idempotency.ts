import { createHash, randomUUID } from "node:crypto";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import type { Actor } from "peal-domain-shared/Actor";
import { dateAt } from "../Dates.ts";
import { canonical } from "./Domain.ts";

/** Pending lease duration while a request is in flight (60 seconds). */
export const pendingLeaseMs = 60_000;

/** Completed idempotency record retention (30 days, matching `@alchemy.run/domain` receipts). */
export const completedRetentionMs = 30 * 24 * 60 * 60 * 1000;

/** Outcome of claiming an `Idempotency-Key` slot for a canonicalized request fingerprint. */
export type IdempotencyClaim =
  | { readonly _tag: "Claimed"; readonly token: string }
  | { readonly _tag: "Matched"; readonly pending: boolean }
  | { readonly _tag: "Conflict" };

/**
 * Durable store of `Idempotency-Key` payload fingerprints for public API
 * mutations (`api.idempotency_keys` on Postgres, or in memory in tests).
 *
 * Ensures that reusing an `Idempotency-Key` with a different request payload
 * on the same operation & target entity is rejected with `409
 * IdempotencyKeyReused` consistently across `Domain.Aggregate` commands,
 * `Domain.Decision` commands (whose two-phase commit does not compare command
 * fingerprints), mixed multi-command handlers, and store-backed mutations,
 * while identical retries proceed idempotently.
 */
export class IdempotencyKeys extends Context.Service<
  IdempotencyKeys,
  {
    readonly claim: (
      scopeKey: string,
      requestHash: string,
      now: Date,
      pendingUntil: Date,
    ) => Effect.Effect<IdempotencyClaim>;
    readonly complete: (
      scopeKey: string,
      token: string,
      completedUntil: Date,
    ) => Effect.Effect<void>;
    readonly markCompleted: (
      scopeKey: string,
      requestHash: string,
      now: Date,
      completedUntil: Date,
    ) => Effect.Effect<void>;
    readonly release: (scopeKey: string, token: string) => Effect.Effect<void>;
  }
>()("Peal/Public/IdempotencyKeys") {}

interface MemoryRecord {
  readonly requestHash: string;
  readonly status: "pending" | "pending_shared" | "completed";
  readonly token: string;
  readonly expiresAt: number;
}

/** In-memory {@link IdempotencyKeys} for tests and local runs. */
export const MemoryIdempotencyKeys = Layer.sync(IdempotencyKeys, () => {
  const records = new Map<string, MemoryRecord>();
  return IdempotencyKeys.of({
    claim: (scopeKey, requestHash, now, pendingUntil) =>
      Effect.sync(() => {
        const nowMs = now.getTime();
        const existing = records.get(scopeKey);
        if (existing !== undefined && existing.expiresAt > nowMs) {
          if (existing.requestHash !== requestHash) {
            return { _tag: "Conflict" } as const;
          }
          if (existing.status === "completed") {
            return { _tag: "Matched", pending: false } as const;
          }
          records.set(scopeKey, {
            ...existing,
            status: "pending_shared",
            expiresAt: Math.max(existing.expiresAt, pendingUntil.getTime()),
          });
          return { _tag: "Matched", pending: true } as const;
        }
        const token = randomUUID();
        records.set(scopeKey, {
          requestHash,
          status: "pending",
          token,
          expiresAt: pendingUntil.getTime(),
        });
        return { _tag: "Claimed", token } as const;
      }),
    complete: (scopeKey, token, completedUntil) =>
      Effect.sync(() => {
        const existing = records.get(scopeKey);
        if (existing !== undefined && existing.token === token) {
          records.set(scopeKey, {
            ...existing,
            status: "completed",
            expiresAt: Math.max(existing.expiresAt, completedUntil.getTime()),
          });
        }
      }),
    markCompleted: (scopeKey, requestHash, now, completedUntil) =>
      Effect.sync(() => {
        const nowMs = now.getTime();
        const existing = records.get(scopeKey);
        if (
          existing === undefined ||
          existing.expiresAt <= nowMs ||
          existing.requestHash === requestHash
        ) {
          records.set(scopeKey, {
            requestHash,
            status: "completed",
            token: existing?.token ?? randomUUID(),
            expiresAt:
              existing !== undefined && existing.requestHash === requestHash
                ? Math.max(existing.expiresAt, completedUntil.getTime())
                : completedUntil.getTime(),
          });
        }
      }),
    release: (scopeKey, token) =>
      Effect.sync(() => {
        const existing = records.get(scopeKey);
        if (existing !== undefined && existing.token === token && existing.status === "pending") {
          records.delete(scopeKey);
        }
      }),
  });
});

const sha256 = (...parts: ReadonlyArray<string>): string =>
  createHash("sha256").update(parts.join("\u0000")).digest("hex");

const normalizePath = (pathname: string): string => {
  const trimmed = pathname.replace(/\/+$/u, "");
  return trimmed === "" ? "/" : trimmed;
};

const canonicalQuery = (params: URLSearchParams): string =>
  canonical(
    [...params.entries()].toSorted(([k1, v1], [k2, v2]) =>
      k1 === k2 ? v1.localeCompare(v2) : k1.localeCompare(k2),
    ),
  );

const isMutatingMethod = (method: string): boolean =>
  method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";

// Routes that own their own domain-level idempotency error contract & dryRun semantics.
const selfManagedPaths = new Set(["/api/v1/posts/bulk-import"]);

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
    const isValidateOnly =
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      (parsed as { readonly validateOnly?: unknown }).validateOnly === true;
    return { canonicalBody: canonical(parsed), isValidateOnly };
  } catch {
    return { canonicalBody: raw, isValidateOnly: false };
  }
};

/**
 * Verifies `Idempotency-Key` payload consistency on mutating public API
 * requests before the route handler runs.
 *
 * - Skips read-only methods, missing/invalid keys, unauthenticated/non-member
 *   callers, multipart bodies, `validateOnly: true` previews on ads endpoints
 *   that support them, and routes with their own idempotency contract
 *   (`POST /api/v1/posts/bulk-import`).
 * - Returns `409 IdempotencyKeyReused` when the same key is reused on the same
 *   `(workspaceId, method, path)` with a different canonical query or body.
 * - Releases an unshared pending claim on non-2xx responses, failures, or
 *   interruption so rejected requests never poison the key; commits for 30
 *   days on 2xx (including when a concurrent identical request succeeded).
 */
export const withIdempotencyGuard = <E, R>(
  store: IdempotencyKeys["Service"],
  actor: Actor,
  request: HttpServerRequest,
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
    const url = new URL(request.url, "http://localhost");
    const path = normalizePath(url.pathname);
    if (selfManagedPaths.has(path)) {
      return yield* httpEffect;
    }
    const bodyResult = yield* Effect.result(request.text);
    if (bodyResult._tag === "Failure") {
      return yield* httpEffect;
    }
    const { canonicalBody, isValidateOnly } = parseRequestBody(bodyResult.success);
    if (request.method === "POST" && validateOnlyPaths.has(path) && isValidateOnly) {
      return yield* httpEffect;
    }

    const scopeKey = sha256(actor.workspaceId, request.method, path, key);
    const requestHash = sha256(canonicalQuery(url.searchParams), canonicalBody);
    const nowMs = yield* Clock.currentTimeMillis;
    const claim = yield* store.claim(
      scopeKey,
      requestHash,
      dateAt(nowMs),
      dateAt(nowMs + pendingLeaseMs),
    );
    if (claim._tag === "Conflict") {
      return HttpServerResponse.jsonUnsafe({ _tag: "IdempotencyKeyReused" }, { status: 409 });
    }
    if (claim._tag === "Matched") {
      if (!claim.pending) {
        return yield* httpEffect;
      }
      return yield* Effect.onExit(httpEffect, (exit) =>
        Exit.isSuccess(exit) && exit.value.status >= 200 && exit.value.status < 300
          ? store.markCompleted(
              scopeKey,
              requestHash,
              dateAt(nowMs),
              dateAt(nowMs + completedRetentionMs),
            )
          : Effect.void,
      );
    }

    return yield* Effect.onExit(httpEffect, (exit) =>
      Exit.isSuccess(exit) && exit.value.status >= 200 && exit.value.status < 300
        ? store.complete(scopeKey, claim.token, dateAt(nowMs + completedRetentionMs))
        : store.release(scopeKey, claim.token),
    );
  });
