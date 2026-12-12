import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Subscription } from "effect/ui";
import {
  DEFAULT_MAX_AGE_MS,
  forgetUserQueryCacheEffect,
  forgetWorkspaceQueryCacheEffect,
  type IdbBackend,
} from "#sync/idb-kvs";

const SESSION_HINT_KEY = "peal:session-hint";
const AUTH_BROADCAST_CHANNEL = "peal:auth";
const AUTH_STORAGE_EVENT_KEY = "peal:auth:event";

export const SessionUserSchema = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  image: Schema.NullOr(Schema.String),
  impersonatedBy: Schema.NullOr(Schema.String),
});
export type SessionUser = typeof SessionUserSchema.Type;

export const SessionHintSchema = Schema.Struct({
  user: SessionUserSchema,
  lastWorkspaceSlug: Schema.String,
  savedAt: Schema.Finite,
});
export type SessionHint = typeof SessionHintSchema.Type;

export const AuthBroadcastEventSchema = Schema.Union([
  Schema.TaggedStruct("SignedOut", { userId: Schema.String }),
  Schema.TaggedStruct("SwitchedUser", { previousUserId: Schema.String, nextUserId: Schema.String }),
]);
export type AuthBroadcastEvent = typeof AuthBroadcastEventSchema.Type;

const AuthBroadcastEnvelopeSchema = Schema.Struct({
  id: Schema.String,
  event: AuthBroadcastEventSchema,
});

const decodeHint = Schema.decodeUnknownOption(Schema.fromJsonString(SessionHintSchema));
const encodeHint = Schema.encodeSync(Schema.fromJsonString(SessionHintSchema));
const decodeBroadcastEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(AuthBroadcastEnvelopeSchema),
);
const encodeBroadcastEnvelope = Schema.encodeSync(
  Schema.fromJsonString(AuthBroadcastEnvelopeSchema),
);
const decodeLegacyBroadcast = Schema.decodeUnknownOption(
  Schema.fromJsonString(AuthBroadcastEventSchema),
);
const encodeJsonUnknown = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

let broadcastSeq = 0;

const tabOrigin = typeof performance !== "undefined" ? String(performance.timeOrigin) : "server";

const nextBroadcastId = (): string => {
  broadcastSeq += 1;
  return `${tabOrigin}-${DateTime.toEpochMillis(DateTime.nowUnsafe())}-${broadcastSeq}`;
};

const openAuthBroadcastChannel = (onRaw: (raw: unknown) => void): BroadcastChannel | null => {
  try {
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      channel.onmessage = (event) => onRaw(event.data);
      return channel;
    }
    return null;
  } catch {
    return null;
  }
};

/**
 * Reads the non-secret render-first session hint from `localStorage`.
 * Drops expired (> 7 days) or corrupt entries cleanly without throwing.
 */
export const readSessionHint = (
  nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): SessionHint | null => {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(SESSION_HINT_KEY);
    if (raw === null) {
      return null;
    }
    const decoded = decodeHint(raw);
    if (Option.isNone(decoded) || nowMs - decoded.value.savedAt > DEFAULT_MAX_AGE_MS) {
      window.localStorage.removeItem(SESSION_HINT_KEY);
      return null;
    }
    return decoded.value;
  } catch {
    return null;
  }
};

export const writeSessionHint = (hint: SessionHint): void => {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(SESSION_HINT_KEY, encodeHint(hint));
  } catch {
    // Storage unavailable (private browsing / quota).
  }
};

export const clearSessionHint = (): void => {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // Storage unavailable.
  }
};

export const broadcastAuthEvent = (event: AuthBroadcastEvent): void => {
  if (typeof window === "undefined") {
    return;
  }
  const serialized = encodeBroadcastEnvelope({
    id: nextBroadcastId(),
    event,
  });
  try {
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      channel.postMessage(serialized);
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel unavailability.
  }
  try {
    window.localStorage.setItem(AUTH_STORAGE_EVENT_KEY, serialized);
  } catch {
    // Ignore storage unavailability.
  }
};

const BetterAuthSessionResponse = Schema.Struct({
  session: Schema.Struct({
    impersonatedBy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
  user: Schema.Struct({
    id: Schema.String,
    email: Schema.String,
    name: Schema.String,
    image: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
});

export type SessionCheckResult =
  | { readonly _tag: "Authenticated"; readonly user: SessionUser }
  | { readonly _tag: "Unauthenticated" }
  | { readonly _tag: "Offline" };

/**
 * Verifies the active browser session in the background via Better Auth's
 * `GET /api/auth/get-session`. Distinguishes `Unauthenticated` (401/403/null)
 * from `Offline` (network failure / 5xx) so offline reloads never log users out.
 */
export const fetchCurrentSessionEffect = (options?: {
  readonly baseUrl?: string | undefined;
  readonly fetchImpl?: typeof globalThis.fetch | undefined;
}): Effect.Effect<SessionCheckResult> => {
  if (
    options?.baseUrl === undefined &&
    options?.fetchImpl === undefined &&
    typeof window === "undefined"
  ) {
    return Effect.succeed({ _tag: "Offline" } as const);
  }
  const baseUrl = (options?.baseUrl ?? "").replace(/\/$/u, "");
  const doFetch = options?.fetchImpl ?? globalThis.fetch;

  return Effect.tryPromise({
    try: async (): Promise<SessionCheckResult> => {
      const response = await doFetch(`${baseUrl}/api/auth/get-session`, {
        method: "GET",
        credentials: "include",
        headers: { accept: "application/json" },
      });
      if (response.status === 401 || response.status === 403) {
        return { _tag: "Unauthenticated" };
      }
      if (!response.ok) {
        return { _tag: "Offline" };
      }
      const data: unknown = await response.json();
      if (data === null || data === undefined) {
        return { _tag: "Unauthenticated" };
      }
      const decoded = Schema.decodeUnknownOption(BetterAuthSessionResponse)(data);
      if (Option.isNone(decoded)) {
        return { _tag: "Unauthenticated" };
      }
      const { user, session } = decoded.value;
      return {
        _tag: "Authenticated",
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image ?? null,
          impersonatedBy: session.impersonatedBy ?? null,
        },
      };
    },
    catch: () => ({ _tag: "Offline" }) as const,
  }).pipe(Effect.orElseSucceed(() => ({ _tag: "Offline" }) as const));
};

export type AuthMutationResult =
  | { readonly _tag: "Ok"; readonly user: SessionUser | null }
  | { readonly _tag: "Error"; readonly message: string };

const extractErrorMessage = (payload: unknown, fallback: string): string => {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "message" in payload &&
    typeof (payload as { readonly message: unknown }).message === "string" &&
    (payload as { readonly message: string }).message.trim() !== ""
  ) {
    return (payload as { readonly message: string }).message;
  }
  return fallback;
};

const postAuthJson = (
  path: string,
  body: Record<string, unknown>,
  options?: {
    readonly baseUrl?: string | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
    readonly fallbackError: string;
  },
): Effect.Effect<AuthMutationResult> => {
  const baseUrl = (options?.baseUrl ?? "").replace(/\/$/u, "");
  const doFetch = options?.fetchImpl ?? globalThis.fetch;

  return Effect.tryPromise({
    try: async (): Promise<AuthMutationResult> => {
      const response = await doFetch(`${baseUrl}${path}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: encodeJsonUnknown(body),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        return {
          _tag: "Error",
          message: extractErrorMessage(payload, options?.fallbackError ?? "Request failed"),
        };
      }
      if (
        typeof payload === "object" &&
        payload !== null &&
        "user" in payload &&
        typeof (payload as { readonly user: unknown }).user === "object" &&
        (payload as { readonly user: unknown }).user !== null
      ) {
        const rawUser = (payload as { readonly user: Record<string, unknown> }).user;
        if (
          typeof rawUser["id"] === "string" &&
          typeof rawUser["email"] === "string" &&
          typeof rawUser["name"] === "string"
        ) {
          return {
            _tag: "Ok",
            user: {
              id: rawUser["id"],
              email: rawUser["email"],
              name: rawUser["name"],
              image: typeof rawUser["image"] === "string" ? rawUser["image"] : null,
              impersonatedBy: null,
            },
          };
        }
      }
      return { _tag: "Ok", user: null };
    },
    catch: () => ({ _tag: "Error", message: options?.fallbackError ?? "Network error" }) as const,
  }).pipe(
    Effect.orElseSucceed(
      () => ({ _tag: "Error", message: options?.fallbackError ?? "Network error" }) as const,
    ),
  );
};

export const signInEmailEffect = (
  input: { readonly email: string; readonly password: string },
  options?: {
    readonly baseUrl?: string | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
  },
): Effect.Effect<AuthMutationResult> =>
  postAuthJson("/api/auth/sign-in/email", input, {
    ...options,
    fallbackError: "Invalid email or password",
  });

export const signUpEmailEffect = (
  input: { readonly name: string; readonly email: string; readonly password: string },
  options?: {
    readonly baseUrl?: string | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
  },
): Effect.Effect<AuthMutationResult> =>
  postAuthJson("/api/auth/sign-up/email", input, {
    ...options,
    fallbackError: "Unable to create account",
  });

/**
 * Full privacy-safe sign-out sequence:
 * 1. Arms the synchronous IDB write barrier and awaits deletion of all cached
 *    entries for `userId` BEFORE any navigation occurs.
 * 2. Clears the `localStorage` session hint and notifies sibling tabs.
 * 3. Calls Better Auth `POST /api/auth/sign-out`.
 */
export const signOutEffect = (options: {
  readonly userId: string | null;
  readonly baseUrl?: string | undefined;
  readonly fetchImpl?: typeof globalThis.fetch | undefined;
  readonly backend?: IdbBackend | undefined;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    clearSessionHint();
    if (options.userId !== null) {
      yield* forgetUserQueryCacheEffect(options.userId, options.backend);
      broadcastAuthEvent({ _tag: "SignedOut", userId: options.userId });
    }
    const baseUrl = (options.baseUrl ?? "").replace(/\/$/u, "");
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    yield* Effect.tryPromise({
      try: () =>
        doFetch(`${baseUrl}/api/auth/sign-out`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      catch: () => undefined,
    }).pipe(Effect.ignore);
  });

/**
 * Scoped cache cleanup when a Domain query or view returns a `Denied` refusal:
 * - `Unauthorized`: purges the signed-in user's entire IDB cache & clears hint.
 * - `WorkspaceNotFound`: purges ONLY the revoked workspace's IDB cache so other
 *   workspaces remain cached cleanly.
 */
export const handleDomainRefusalEffect = (options: {
  readonly refusalTag: "Unauthorized" | "WorkspaceNotFound" | "SecondStepRequired";
  readonly userId: string;
  readonly workspaceId?: string | undefined;
  readonly backend?: IdbBackend | undefined;
}): Effect.Effect<void> => {
  if (options.refusalTag === "Unauthorized") {
    return Effect.gen(function* () {
      clearSessionHint();
      yield* forgetUserQueryCacheEffect(options.userId, options.backend);
    });
  }
  if (options.refusalTag === "WorkspaceNotFound" && options.workspaceId !== undefined) {
    return forgetWorkspaceQueryCacheEffect(options.userId, options.workspaceId, options.backend);
  }
  return Effect.void;
};

/**
 * Reactive Effect UI subscription listening for cross-tab sign-out or account
 * switch broadcasts (`BroadcastChannel` + `storage` fallback).
 */
export const otherTabsAuthSubscription = <Msg>(
  toMessage: (event: AuthBroadcastEvent) => Msg,
): Subscription.Subscription<Msg> =>
  Subscription.make("peal/auth/other-tabs", [], () =>
    Stream.callback<AuthBroadcastEvent>((queue) =>
      Effect.gen(function* () {
        if (typeof window === "undefined") {
          return;
        }
        const seenIds = new Set<string>();
        const emitRaw = (raw: unknown) => {
          if (typeof raw !== "string") {
            return;
          }
          const envelope = decodeBroadcastEnvelope(raw);
          if (Option.isSome(envelope)) {
            if (seenIds.has(envelope.value.id)) {
              return;
            }
            seenIds.add(envelope.value.id);
            if (seenIds.size > 32) {
              const oldest = seenIds.values().next().value;
              if (oldest !== undefined) {
                seenIds.delete(oldest);
              }
            }
            Queue.offerUnsafe(queue, envelope.value.event);
            return;
          }
          const legacy = decodeLegacyBroadcast(raw);
          if (Option.isSome(legacy)) {
            Queue.offerUnsafe(queue, legacy.value);
          }
        };

        const channel = openAuthBroadcastChannel(emitRaw);

        const onStorage = (event: StorageEvent) => {
          if (event.key !== AUTH_STORAGE_EVENT_KEY || event.newValue === null) {
            return;
          }
          emitRaw(event.newValue);
        };
        window.addEventListener("storage", onStorage);

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            window.removeEventListener("storage", onStorage);
            channel?.close();
          }),
        );
      }),
    ).pipe(Stream.map(toMessage)),
  );
