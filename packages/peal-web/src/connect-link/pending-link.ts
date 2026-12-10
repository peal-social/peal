import { Effect, Option, Schema } from "effect";
import { PlatformSchema } from "peal-contract/platform";
import type { Platform } from "peal-contract/platform";
import { browserSessionStorage, BrowserStorage } from "#browser/storage.ts";

// The platform sends the browser back to one callback page, the same for
// members connecting in the app and for people who came through a connect
// link. The tab remembers, between leaving for the platform and coming
// back, the link it started from, so the callback page completes that
// link's sign-in. It is no secret, and proves nothing: the server completes
// a link's sign-in for the browser that holds its cookie alone.
const storageKey = "peal.connect-link.pending";

export const PendingBrandSchema = Schema.Struct({
  accentColor: Schema.NullOr(Schema.String),
  logoUrl: Schema.NullOr(Schema.String),
  name: Schema.String,
});

export type PendingBrand = typeof PendingBrandSchema.Type;

const PendingSchema = Schema.Struct({
  brand: PendingBrandSchema.pipe(Schema.NullOr, Schema.optionalKey),
  platform: PlatformSchema,
  token: Schema.String,
});

export type PendingLink = typeof PendingSchema.Type;

const decodePending = Schema.decodeUnknownOption(Schema.fromJsonString(PendingSchema));
const encodePending = Schema.encodeEffect(Schema.fromJsonString(PendingSchema));

/** Remembers the link whose sign-in is about to leave for the platform. */
export const rememberLink = (pending: PendingLink): void => {
  for (const tab of Option.toArray(browserSessionStorage())) {
    tab.setItem(storageKey, JSON.stringify(pending));
  }
};

/** Effect-native version of `rememberLink` backed by `BrowserStorage`. */
export const rememberLinkEffect = (
  pending: PendingLink,
): Effect.Effect<void, never, BrowserStorage> =>
  Effect.gen(function* remember() {
    const { session } = yield* BrowserStorage;

    yield* encodePending(pending).pipe(
      Effect.flatMap((encoded) => session.set(storageKey, encoded)),
      Effect.ignore,
    );
  });

/**
 * The token of the link this tab started a sign-in from for the platform,
 * or null when the tab started none.
 */
export const pendingLink = (platform: Platform): string | null =>
  browserSessionStorage().pipe(
    Option.flatMap((tab) => Option.fromNullOr(tab.getItem(storageKey))),
    Option.flatMap(decodePending),
    Option.filter((pending) => pending.platform === platform),
    Option.map(({ token }) => token),
    Option.getOrNull,
  );

/** Effect-native version of `pendingLink` backed by `BrowserStorage`. */
export const pendingLinkEffect = (
  platform: Platform,
): Effect.Effect<string | null, never, BrowserStorage> =>
  Effect.map(pendingLinkEntryEffect(platform), (entry) => (entry === null ? null : entry.token));

/** Reads the full pending link entry (token and optional partner branding) for a platform. */
export const pendingLinkEntryEffect = (
  platform: Platform,
): Effect.Effect<PendingLink | null, never, BrowserStorage> =>
  Effect.gen(function* readLink() {
    const { session } = yield* BrowserStorage;
    const raw = yield* session.get(storageKey).pipe(Effect.orElseSucceed(() => undefined));

    return Option.fromUndefinedOr(raw).pipe(
      Option.flatMap(decodePending),
      Option.filter((pending) => pending.platform === platform),
      Option.getOrNull,
    );
  });

/** Forgets the link once its sign-in ended, or another connection starts. */
export const forgetLink = (): void => {
  for (const tab of Option.toArray(browserSessionStorage())) {
    tab.removeItem(storageKey);
  }
};

/** Effect-native version of `forgetLink` backed by `BrowserStorage`. */
export const forgetLinkEffect: Effect.Effect<void, never, BrowserStorage> = Effect.gen(
  function* forget() {
    const { session } = yield* BrowserStorage;

    yield* session.remove(storageKey).pipe(Effect.ignore);
  },
);
