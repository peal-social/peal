import type { Internals } from "@alchemy.run/domain/Model";
import type { StoredViewSnapshot } from "@alchemy.run/domain/Platform";
import {
  CurrentActor,
  Forbidden,
  NotSignedIn,
  requireWorkspaceAccess,
  WorkspaceAds,
  WorkspaceAnalytics,
  WorkspaceConnections,
  WorkspaceEntitlements,
  WorkspaceKeys,
  WorkspaceMembers,
  WorkspaceOrganicAnalytics,
  WorkspacePosts,
  WorkspaceQueueSlots,
  WorkspaceReviews,
  WorkspaceWebhooks,
} from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FindMyWay from "effect/http/FindMyWay";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { AuthServiceShape } from "../auth/AuthContext.ts";

const PRIVATE_NO_STORE = "private, no-store";
const MAX_VIEW_CACHE_ENTRIES = 2048;
const textEncoder = new TextEncoder();
const NULL_JSON_BYTES = textEncoder.encode("null");

/**
 * Maximum total UTF-8 byte size held by the HTTP encoded view response cache across all workspaces.
 * Bounded well within the server memory budget; LRU eviction drops the least-recently-used entries
 * whenever inserting a new encoded view response would exceed this limit.
 */
export const MaxViewReadCacheBytes = Context.Reference<number>("Peal/MaxViewReadCacheBytes", {
  defaultValue: () => 32 * 1024 * 1024,
});

const encodeNotSignedIn = Schema.encodeEffect(Schema.toCodecJson(NotSignedIn));
const encodeForbidden = Schema.encodeEffect(Schema.toCodecJson(Forbidden));
const decodeWorkspaceId = Schema.decodeUnknownOption(WorkspaceId);

const notSignedInResponse = (
  err: NotSignedIn,
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  encodeNotSignedIn(err).pipe(
    Effect.orDie,
    Effect.map((payload) =>
      HttpServerResponse.jsonUnsafe(payload, {
        headers: { "cache-control": PRIVATE_NO_STORE },
        status: 401,
      }),
    ),
  );

const forbiddenResponse = (err: Forbidden): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  encodeForbidden(err).pipe(
    Effect.orDie,
    Effect.map((payload) =>
      HttpServerResponse.jsonUnsafe(payload, {
        headers: { "cache-control": PRIVATE_NO_STORE },
        status: 403,
      }),
    ),
  );

interface ViewSnapshotIdentity {
  readonly generation?: number;
  readonly seq: number;
  readonly state: StoredViewSnapshot["state"];
  readonly version: number;
}

interface CachedViewBytes {
  readonly body: Uint8Array;
  readonly byteLength: number;
  readonly etag: string;
  readonly generation: number;
  readonly hasState: boolean;
  readonly seq: number;
  readonly version: number;
  readonly workspaceKey: string;
}

interface ViewByteLruStats {
  readonly bytes: number;
  readonly entries: number;
  readonly maxBytes: number;
  readonly maxEntries: number;
}

interface ViewByteLru {
  readonly clear: () => void;
  readonly get: (cacheKey: string, snapshot: ViewSnapshotIdentity) => CachedViewBytes | undefined;
  readonly invalidateWorkspace: (workspaceId: string) => void;
  readonly set: (cacheKey: string, entry: CachedViewBytes) => boolean;
  readonly stats: () => ViewByteLruStats;
}

/**
 * Strong ETag derived from the view snapshot's generation, monotonic version, emitted entry seq,
 * and state presence. Any write, refold that changes state, or view rebuild advances the ETag.
 */
export const etagOfSnapshot = (snapshot: ViewSnapshotIdentity): string =>
  `"v${String(snapshot.generation ?? 0)}-${String(snapshot.version)}-${String(snapshot.seq)}-${snapshot.state === null ? "0" : "1"}"`;

const stripWeakPrefix = (tag: string): string => (tag.startsWith("W/") ? tag.slice(2) : tag);

/** RFC 9110 §13.1.2 weak comparison for `If-None-Match` (exact tag, `W/` tag, comma list, or `*`). */
export const matchesIfNoneMatch = (header: string | undefined, etag: string): boolean => {
  if (header === undefined) {
    return false;
  }

  const trimmed = header.trim();
  if (trimmed === "*") {
    return true;
  }

  const target = stripWeakPrefix(etag);
  if (stripWeakPrefix(trimmed) === target) {
    return true;
  }

  for (const part of trimmed.split(",")) {
    const candidate = part.trim();
    if (candidate === "*" || stripWeakPrefix(candidate) === target) {
      return true;
    }
  }

  return false;
};

/**
 * Bounded LRU cache holding at most one encoded JSON response per `(view, key)`.
 * Never exceeds `maxBytes` or `maxEntries`; evicts least-recently-used entries in O(1) via `Map`
 * insertion order, and supports instant per-workspace eviction on GDPR erasure.
 */
export const makeViewByteLru = (
  maxBytes: number,
  maxEntries = MAX_VIEW_CACHE_ENTRIES,
): ViewByteLru => {
  const entries = new Map<string, CachedViewBytes>();
  let totalBytes = 0;

  const remove = (cacheKey: string): void => {
    const existing = entries.get(cacheKey);
    if (existing !== undefined && entries.delete(cacheKey)) {
      totalBytes -= existing.byteLength;
    }
  };

  return {
    clear: () => {
      entries.clear();
      totalBytes = 0;
    },
    get: (cacheKey, snapshot) => {
      const existing = entries.get(cacheKey);
      if (existing === undefined) {
        return undefined;
      }

      const generation = snapshot.generation ?? 0;
      const hasState = snapshot.state !== null;
      if (
        existing.version !== snapshot.version ||
        existing.seq !== snapshot.seq ||
        existing.generation !== generation ||
        existing.hasState !== hasState
      ) {
        return undefined;
      }

      entries.delete(cacheKey);
      entries.set(cacheKey, existing);

      return existing;
    },
    invalidateWorkspace: (workspaceId) => {
      for (const [cacheKey, entry] of entries) {
        if (entry.workspaceKey === workspaceId) {
          entries.delete(cacheKey);
          totalBytes -= entry.byteLength;
        }
      }
    },
    set: (cacheKey, entry) => {
      remove(cacheKey);

      if (maxBytes <= 0 || maxEntries <= 0 || entry.byteLength > maxBytes) {
        return false;
      }

      while (
        entries.size > 0 &&
        (totalBytes + entry.byteLength > maxBytes || entries.size >= maxEntries)
      ) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        remove(oldestKey);
      }

      entries.set(cacheKey, entry);
      totalBytes += entry.byteLength;

      return true;
    },
    stats: () => ({
      bytes: totalBytes,
      entries: entries.size,
      maxBytes,
      maxEntries,
    }),
  };
};

type ViewAuthorizer = (workspaceId: WorkspaceId) => Effect.Effect<void, Forbidden, CurrentActor>;

interface CachedViewSpec {
  readonly authorize: ViewAuthorizer;
  readonly encodeJsonBytes: (rawState: StoredViewSnapshot["state"]) => Effect.Effect<Uint8Array>;
  readonly name: string;
}

const makeViewSpec = <T, E>(
  view: {
    readonly viewName: string;
    readonly definition: {
      readonly state?: Schema.Codec<T, E>;
    };
  },
  authorize: ViewAuthorizer,
): CachedViewSpec => {
  const stateSchema = view.definition.state;
  if (stateSchema === undefined) {
    return {
      authorize,
      encodeJsonBytes: () => Effect.succeed(NULL_JSON_BYTES),
      name: view.viewName,
    };
  }

  const codec = Schema.toCodecJson(stateSchema);
  const decodeState = Schema.decodeUnknownEffect(codec);
  const encodeState = Schema.encodeEffect(codec);

  return {
    authorize,
    encodeJsonBytes: (rawState: StoredViewSnapshot["state"]): Effect.Effect<Uint8Array> =>
      decodeState(rawState).pipe(
        Effect.flatMap(encodeState),
        Effect.map((encoded) => textEncoder.encode(JSON.stringify(encoded))),
        Effect.orDie,
      ),
    name: view.viewName,
  };
};

const authorizeWorkspaceRead: ViewAuthorizer = (workspaceId) =>
  Effect.asVoid(requireWorkspaceAccess(workspaceId, "workspace:read", "workspace:read"));

const authorizeAdsRead: ViewAuthorizer = (workspaceId) =>
  Effect.asVoid(requireWorkspaceAccess(workspaceId, "ads:read", "ads:read"));

const authorizeWebhooksManage: ViewAuthorizer = (workspaceId) =>
  Effect.asVoid(requireWorkspaceAccess(workspaceId, "webhooks:manage", "workspace:write"));

const authorizeOrganicAnalyticsRead: ViewAuthorizer = (workspaceId) =>
  Effect.asVoid(requireWorkspaceAccess(workspaceId, "analytics:read", "workspace:read"));

const authorizeCombinedAnalyticsRead: ViewAuthorizer = (workspaceId) =>
  Effect.gen(function* () {
    yield* requireWorkspaceAccess(workspaceId, "analytics:read", "workspace:read");
    yield* requireWorkspaceAccess(workspaceId, "ads:read", "ads:read");
  });

/**
 * Every view exposed on `GET /v1/<ViewName>/:key` in `pealHttpExpose`, paired with the exact
 * `requireWorkspaceAccess` authorization contract declared by each view's domain layer.
 */
const CACHED_VIEW_SPECS: readonly CachedViewSpec[] = [
  makeViewSpec(WorkspacePosts, authorizeWorkspaceRead),
  makeViewSpec(WorkspaceMembers, authorizeWorkspaceRead),
  makeViewSpec(WorkspaceKeys, authorizeWorkspaceRead),
  makeViewSpec(WorkspaceConnections, authorizeWorkspaceRead),
  makeViewSpec(WorkspaceEntitlements, authorizeWorkspaceRead),
  makeViewSpec(WorkspaceQueueSlots, authorizeWorkspaceRead),
  makeViewSpec(WorkspaceReviews, authorizeWorkspaceRead),
  makeViewSpec(WorkspaceAds, authorizeAdsRead),
  makeViewSpec(WorkspaceWebhooks, authorizeWebhooksManage),
  makeViewSpec(WorkspaceOrganicAnalytics, authorizeOrganicAnalyticsRead),
  makeViewSpec(WorkspaceAnalytics, authorizeCombinedAnalyticsRead),
];

const cachedViewRoutes = FindMyWay.make<CachedViewSpec>();
for (const spec of CACHED_VIEW_SPECS) {
  cachedViewRoutes.on("GET", `/v1/${spec.name}/:key`, spec);
}

interface ViewReadCacheHandler {
  readonly invalidateWorkspace: (workspaceId: string) => void;
  readonly stats: () => ViewByteLruStats;
  readonly wrap: <E, R>(
    fallback: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ) => Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    E,
    R | HttpServerRequest.HttpServerRequest
  >;
}

/**
 * Serves plain `GET /v1/<ViewName>/:key` reads from a bounded, version-keyed JSON byte cache with
 * `ETag` / `If-None-Match` (`304 Not Modified`) support, eliminating repeated full-list schema
 * decode/encode/stringify passes on unchanged views.
 *
 * Security & consistency invariants:
 * 1. Requests with query parameters (`?stream=...&version=...`, `?sig=...`, or malformed params)
 *    bypass the cache and run through the standard `HttpApiBuilder` handler unchanged.
 * 2. Full authentication (`auth.resolveHeaders`, including revocation) and workspace/role/scope
 *    authorization (`spec.authorize`) run BEFORE reading storage or touching the byte cache.
 * 3. Every cached entry is keyed by `(viewName, key, generation, version, seq, hasState)` and
 *    invalidated immediately on any write, refold, or workspace erasure.
 */
export const makeViewReadCacheHandler = (deps: {
  readonly auth: AuthServiceShape;
  readonly internals: Internals["Service"];
  readonly maxBytes: number;
}): ViewReadCacheHandler => {
  const { auth, internals, maxBytes } = deps;
  const cache = makeViewByteLru(maxBytes);

  const respondFromCache = (
    request: HttpServerRequest.HttpServerRequest,
    spec: CachedViewSpec,
    workspaceId: WorkspaceId,
    snapshot: StoredViewSnapshot,
  ): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
    Effect.gen(function* () {
      const etag = etagOfSnapshot(snapshot);
      if (matchesIfNoneMatch(request.headers["if-none-match"], etag)) {
        return HttpServerResponse.empty({
          headers: {
            "cache-control": PRIVATE_NO_STORE,
            etag,
          },
          status: 304,
        });
      }

      const cacheKey = `${spec.name}\0${workspaceId}`;
      let entry = cache.get(cacheKey, snapshot);
      if (entry === undefined) {
        const body =
          snapshot.state === null ? NULL_JSON_BYTES : yield* spec.encodeJsonBytes(snapshot.state);
        entry = {
          body,
          byteLength: body.byteLength,
          etag,
          generation: snapshot.generation ?? 0,
          hasState: snapshot.state !== null,
          seq: snapshot.seq,
          version: snapshot.version,
          workspaceKey: workspaceId,
        };
        cache.set(cacheKey, entry);
      }

      return HttpServerResponse.uint8Array(entry.body, {
        contentType: "application/json",
        headers: {
          "cache-control": PRIVATE_NO_STORE,
          etag: entry.etag,
        },
        status: 200,
      });
    });

  return {
    invalidateWorkspace: cache.invalidateWorkspace,
    stats: cache.stats,
    wrap: <E, R>(fallback: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;

        // Bypass for non-GET or any query string (`?stream=&version=&sig=` consistency waits, etc.).
        if (request.method !== "GET" || request.url.includes("?")) {
          return yield* fallback;
        }

        const matched = cachedViewRoutes.find("GET", request.url);
        if (matched === undefined) {
          return yield* fallback;
        }

        const rawKey = matched.params["key"];
        const parsedKey = rawKey === undefined ? Option.none() : decodeWorkspaceId(rawKey);
        if (Option.isNone(parsedKey)) {
          return yield* fallback;
        }

        const spec = matched.handler;
        const workspaceId = parsedKey.value;
        const viewStore = internals.views.get(spec.name);
        if (viewStore === undefined) {
          return yield* fallback;
        }

        // 1. Authenticate FIRST (fresh per request turn after RequestLimits clears RequestAuthMemo).
        const actorOutcome = yield* auth.resolveHeaders(request.headers).pipe(Effect.result);
        if (Result.isFailure(actorOutcome)) {
          return yield* notSignedInResponse(actorOutcome.failure);
        }

        // 2. Authorize workspace membership, role capability, and API/MCP scope BEFORE touching cache.
        const accessOutcome = yield* spec
          .authorize(workspaceId)
          .pipe(Effect.provideService(CurrentActor, actorOutcome.success), Effect.result);
        if (Result.isFailure(accessOutcome)) {
          return yield* forbiddenResponse(accessOutcome.failure);
        }

        // 3. Yield once so queued in-process view deliveries can advance, then read current snapshot.
        yield* Effect.yieldNow;
        const snapshot = yield* viewStore.read(workspaceId);

        return yield* respondFromCache(request, spec, workspaceId, snapshot);
      }),
  };
};
