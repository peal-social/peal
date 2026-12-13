import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Subscription } from "effect/ui";
import { t } from "#lib/i18n";
import { PENDING_OAUTH_STORAGE_KEY } from "#sync/connect";
import {
  DEFAULT_MAX_AGE_MS,
  forgetUserQueryCacheEffect,
  forgetWorkspaceQueryCacheEffect,
  type IdbBackend,
} from "#sync/idb-kvs";

const SESSION_HINT_KEY = "peal:session-hint";
const AUTH_BROADCAST_CHANNEL = "peal:auth";
const AUTH_STORAGE_EVENT_KEY = "peal:auth:event";
const SESSION_CHECK_TIMEOUT = "5 seconds" as const;
const SIGN_OUT_TIMEOUT = "3 seconds" as const;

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
  Schema.TaggedStruct("SignedOut", { userId: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("SwitchedUser", { previousUserId: Schema.String, nextUserId: Schema.String }),
]);
export type AuthBroadcastEvent = typeof AuthBroadcastEventSchema.Type;

const AuthBroadcastEnvelopeSchema = Schema.Struct({
  id: Schema.String,
  senderId: Schema.String,
  event: AuthBroadcastEventSchema,
});

type AuthBroadcastEnvelope = typeof AuthBroadcastEnvelopeSchema.Type;

const SignInBodySchema = Schema.Struct({
  email: Schema.String,
  password: Schema.String,
});

const SignUpBodySchema = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  password: Schema.String,
});

const decodeHint = Schema.decodeUnknownOption(Schema.fromJsonString(SessionHintSchema));
const encodeHint = Schema.encodeOption(Schema.fromJsonString(SessionHintSchema));
const decodeBroadcastEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(AuthBroadcastEnvelopeSchema),
);
const encodeBroadcastEnvelope = Schema.encodeOption(
  Schema.fromJsonString(AuthBroadcastEnvelopeSchema),
);
const encodeSignInBody = Schema.encodeEffect(Schema.fromJsonString(SignInBodySchema));
const encodeSignUpBody = Schema.encodeEffect(Schema.fromJsonString(SignUpBodySchema));

const makeTabId = (): string => {
  const origin = typeof performance !== "undefined" ? String(performance.timeOrigin) : "server";
  try {
    return `${origin}-${SecureRandom.uuidV4Unsafe()}`;
  } catch {
    // Fall back to timestamp below.
  }
  return `${origin}-${DateTime.toEpochMillis(DateTime.nowUnsafe())}`;
};

const TAB_ID = makeTabId();
let broadcastSeq = 0;
const sentBroadcastIds = new Set<string>();

const nextBroadcastId = (): string => {
  broadcastSeq += 1;
  return `${TAB_ID}-${broadcastSeq}`;
};

const openAuthBroadcastChannel = (
  onEnvelope: (envelope: AuthBroadcastEnvelope) => void,
): BroadcastChannel | null => {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      channel.onmessage = (event) => {
        const envelope = decodeBroadcastEnvelope(event.data);
        if (Option.isSome(envelope)) {
          onEnvelope(envelope.value);
        }
      };
      return channel;
    }
    return null;
  } catch {
    return null;
  }
};

/**
 * Reads the non-secret render-first session hint from `localStorage`.
 * Drops expired (> 7 days), impersonated, or corrupt entries cleanly without throwing.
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
    if (
      Option.isNone(decoded) ||
      decoded.value.user.impersonatedBy !== null ||
      nowMs - decoded.value.savedAt > DEFAULT_MAX_AGE_MS
    ) {
      window.localStorage.removeItem(SESSION_HINT_KEY);
      return null;
    }
    return decoded.value;
  } catch {
    return null;
  }
};

/**
 * Writes the render-first session hint to `localStorage`.
 * Never persists impersonated customer identities; clears any existing hint instead.
 */
export const writeSessionHint = (hint: SessionHint): void => {
  if (typeof window === "undefined") {
    return;
  }
  if (hint.user.impersonatedBy !== null) {
    clearSessionHint();
    return;
  }
  try {
    const encoded = encodeHint(hint);
    if (Option.isSome(encoded)) {
      window.localStorage.setItem(SESSION_HINT_KEY, encoded.value);
    }
  } catch {
    // Storage unavailable (private browsing / quota).
  }
};

export const clearPendingOAuthContext = (): void => {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.removeItem(PENDING_OAUTH_STORAGE_KEY);
  } catch {
    // Storage unavailable.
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

/**
 * Broadcasts an auth event (`SignedOut` / `SwitchedUser`) to sibling tabs via
 * `BroadcastChannel` and a self-cleaning `storage` signal, tagging `senderId`
 * so the originating tab never echoes its own broadcast back to itself.
 */
export const broadcastAuthEvent = (event: AuthBroadcastEvent): void => {
  if (typeof window === "undefined") {
    return;
  }
  const id = nextBroadcastId();
  sentBroadcastIds.add(id);
  if (sentBroadcastIds.size > 32) {
    const oldest = sentBroadcastIds.values().next().value;
    if (oldest !== undefined) {
      sentBroadcastIds.delete(oldest);
    }
  }
  const encoded = encodeBroadcastEnvelope({
    id,
    senderId: TAB_ID,
    event,
  });
  if (Option.isNone(encoded)) {
    return;
  }
  const serialized = encoded.value;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      channel.postMessage(serialized);
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel unavailability.
  }
  try {
    window.localStorage.setItem(AUTH_STORAGE_EVENT_KEY, serialized);
    // Remove immediately so user IDs never linger in `localStorage`; sibling
    // tabs still receive the `storage` event fired by `setItem`.
    window.localStorage.removeItem(AUTH_STORAGE_EVENT_KEY);
  } catch {
    // Ignore storage unavailability.
  }
};

const BetterAuthUserPayload = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  image: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const BetterAuthSessionResponse = Schema.Struct({
  session: Schema.Struct({
    impersonatedBy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
  user: BetterAuthUserPayload,
});

const BetterAuthMutationResponse = Schema.Struct({
  user: Schema.optionalKey(Schema.NullOr(BetterAuthUserPayload)),
});

const BetterAuthErrorResponse = Schema.Struct({
  message: Schema.String,
});

const normalizeImpersonatedBy = (value: string | null | undefined): string | null =>
  value != null && value.trim() !== "" ? value : null;

export type SessionCheckResult =
  | { readonly _tag: "Authenticated"; readonly user: SessionUser }
  | { readonly _tag: "Unauthenticated" }
  | { readonly _tag: "Offline" };

/**
 * Verifies the active browser session in the background via Better Auth's
 * `GET /api/auth/get-session`. Distinguishes `Unauthenticated` (`401`/`403`/literal `null`)
 * from `Offline` (network failure, timeout, `5xx`, or malformed JSON) so offline
 * reloads and transient proxy errors never log users out.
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
    try: async (signal): Promise<SessionCheckResult> => {
      const response = await doFetch(`${baseUrl}/api/auth/get-session`, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal,
      });
      if (response.status === 401 || response.status === 403) {
        return { _tag: "Unauthenticated" };
      }
      if (!response.ok) {
        return { _tag: "Offline" };
      }
      const data: unknown = await response.json();
      if (data === null) {
        return { _tag: "Unauthenticated" };
      }
      const decoded = Schema.decodeUnknownOption(BetterAuthSessionResponse)(data);
      if (Option.isNone(decoded)) {
        return { _tag: "Offline" };
      }
      const { user, session } = decoded.value;
      return {
        _tag: "Authenticated",
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image ?? null,
          impersonatedBy: normalizeImpersonatedBy(session.impersonatedBy),
        },
      };
    },
    catch: () => ({ _tag: "Offline" }) as const,
  }).pipe(
    Effect.timeoutOption(SESSION_CHECK_TIMEOUT),
    Effect.map((opt) => (Option.isSome(opt) ? opt.value : ({ _tag: "Offline" } as const))),
    Effect.orElseSucceed(() => ({ _tag: "Offline" }) as const),
  );
};

export type AuthMutationResult =
  | { readonly _tag: "Ok"; readonly user: SessionUser | null }
  | { readonly _tag: "Error"; readonly message: string };

const postAuthJson = (
  path: string,
  encodedBody: Effect.Effect<string, Schema.SchemaError>,
  options: {
    readonly baseUrl?: string | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
    readonly fallbackError: string;
  },
): Effect.Effect<AuthMutationResult> => {
  const baseUrl = (options.baseUrl ?? "").replace(/\/$/u, "");
  const doFetch = options.fetchImpl ?? globalThis.fetch;

  return Effect.gen(function* () {
    const serializedBody = yield* encodedBody;

    return yield* Effect.tryPromise({
      try: async (signal): Promise<AuthMutationResult> => {
        const response = await doFetch(`${baseUrl}${path}`, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: serializedBody,
          signal,
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const decodedError = Schema.decodeUnknownOption(BetterAuthErrorResponse)(payload);
          const message =
            Option.isSome(decodedError) && decodedError.value.message.trim() !== ""
              ? decodedError.value.message
              : options.fallbackError;
          return {
            _tag: "Error",
            message,
          };
        }
        const decoded = Schema.decodeUnknownOption(BetterAuthMutationResponse)(payload);
        if (Option.isSome(decoded) && decoded.value.user != null) {
          const { user } = decoded.value;
          return {
            _tag: "Ok",
            user: {
              id: user.id,
              email: user.email,
              name: user.name,
              image: user.image ?? null,
              impersonatedBy: null,
            },
          };
        }
        return { _tag: "Ok", user: null };
      },
      catch: () => ({ _tag: "Error", message: t("auth.networkError") }) as const,
    });
  }).pipe(
    Effect.orElseSucceed(() => ({ _tag: "Error", message: t("auth.networkError") }) as const),
  );
};

export const signInEmailEffect = (
  input: { readonly email: string; readonly password: Redacted.Redacted<string> },
  options?: {
    readonly baseUrl?: string | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
  },
): Effect.Effect<AuthMutationResult> =>
  postAuthJson(
    "/api/auth/sign-in/email",
    encodeSignInBody({ email: input.email, password: Redacted.value(input.password) }),
    {
      ...options,
      fallbackError: t("auth.invalidCredentials"),
    },
  );

export const signUpEmailEffect = (
  input: {
    readonly name: string;
    readonly email: string;
    readonly password: Redacted.Redacted<string>;
  },
  options?: {
    readonly baseUrl?: string | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
  },
): Effect.Effect<AuthMutationResult> =>
  postAuthJson(
    "/api/auth/sign-up/email",
    encodeSignUpBody({
      name: input.name,
      email: input.email,
      password: Redacted.value(input.password),
    }),
    {
      ...options,
      fallbackError: t("auth.signUpFailed"),
    },
  );

/**
 * Full privacy-safe sign-out sequence:
 * 1. Clears the `localStorage` session hint.
 * 2. Arms the synchronous IDB write barrier and awaits deletion of all cached
 *    entries for `userId` BEFORE any navigation occurs.
 * 3. Broadcasts `SignedOut` to sibling tabs (even if `userId === null`).
 * 4. Calls Better Auth `POST /api/auth/sign-out` with a bounded timeout.
 */
export const signOutEffect = (options: {
  readonly userId: string | null;
  readonly baseUrl?: string | undefined;
  readonly fetchImpl?: typeof globalThis.fetch | undefined;
  readonly backend?: IdbBackend | undefined;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    clearSessionHint();
    clearPendingOAuthContext();
    if (options.userId !== null) {
      yield* forgetUserQueryCacheEffect(options.userId, options.backend);
    }
    broadcastAuthEvent({ _tag: "SignedOut", userId: options.userId });
    const baseUrl = (options.baseUrl ?? "").replace(/\/$/u, "");
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    yield* Effect.tryPromise({
      try: (signal) =>
        doFetch(`${baseUrl}/api/auth/sign-out`, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: "{}",
          signal,
        }),
      catch: () => undefined,
    }).pipe(Effect.timeoutOption(SIGN_OUT_TIMEOUT), Effect.ignore);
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
      clearPendingOAuthContext();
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
 * switch broadcasts (`BroadcastChannel` + `storage` fallback), filtering out
 * self-originated messages and deduplicating cross-transport deliveries.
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
        const emitEnvelope = (envelope: AuthBroadcastEnvelope) => {
          const { id, senderId, event } = envelope;
          if (senderId === TAB_ID || sentBroadcastIds.has(id) || seenIds.has(id)) {
            return;
          }
          seenIds.add(id);
          if (seenIds.size > 32) {
            const oldest = seenIds.values().next().value;
            if (oldest !== undefined) {
              seenIds.delete(oldest);
            }
          }
          Queue.offerUnsafe(queue, event);
        };

        const channel = openAuthBroadcastChannel(emitEnvelope);

        const onStorage = (event: StorageEvent) => {
          if (event.key !== AUTH_STORAGE_EVENT_KEY || event.newValue === null) {
            return;
          }
          const envelope = decodeBroadcastEnvelope(event.newValue);
          if (Option.isSome(envelope)) {
            emitEnvelope(envelope.value);
          }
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
