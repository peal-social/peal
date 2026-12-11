import { Effect, Option, Schema } from "effect";
import { ChannelPlatformSchema } from "peal-contract/platform";
import type { ChannelPlatform } from "peal-contract/platform";
import { BrowserStorage } from "#browser/storage.ts";
import { forgetLinkEffect } from "#connect-link/pending-link.ts";

// The platform sends the browser back to one callback page for every
// workspace, so the tab remembers, between leaving for the platform and
// coming back, which workspace the connection is for. The server checks
// that the connection is this member's in this workspace either way.
const storageKey = "peal.channels.pending-connection";

const PendingSchema = Schema.Struct({
  platform: ChannelPlatformSchema,
  workspaceId: Schema.String,
});

export type PendingConnection = typeof PendingSchema.Type;

const decodePending = Schema.decodeUnknownOption(Schema.fromJsonString(PendingSchema));
const encodePending = Schema.encodeEffect(Schema.fromJsonString(PendingSchema));

/**
 * Remembers the connection about to leave for the platform. The tab is on
 * a member's own connection from then on, a new account or a channel
 * reconnected, whatever connect link it opened before: that link is
 * forgotten, or the callback page would hand the member's sign-in to it.
 */
export const rememberConnectionEffect = (
  pending: PendingConnection,
): Effect.Effect<void, never, BrowserStorage> =>
  Effect.gen(function* remember() {
    yield* forgetLinkEffect;

    const { session } = yield* BrowserStorage;

    yield* encodePending(pending).pipe(
      Effect.flatMap((json) => session.set(storageKey, json)),
      Effect.ignore,
    );
  });

/**
 * The workspace of the connection this tab started for the platform, as a
 * string, or null when the tab started none.
 */
export const pendingWorkspaceEffect = (
  platform: ChannelPlatform,
): Effect.Effect<string | null, never, BrowserStorage> =>
  Effect.gen(function* readPending() {
    const { session } = yield* BrowserStorage;
    const raw = yield* session.get(storageKey).pipe(Effect.orElseSucceed(() => undefined));

    return Option.fromUndefinedOr(raw).pipe(
      Option.flatMap(decodePending),
      Option.filter((pending) => pending.platform === platform),
      Option.map(({ workspaceId }) => workspaceId),
      Option.getOrNull,
    );
  });

/** Forgets the connection once the platform sent the member back. */
export const forgetConnectionEffect: Effect.Effect<void, never, BrowserStorage> = Effect.gen(
  function* forget() {
    const { session } = yield* BrowserStorage;

    yield* session.remove(storageKey).pipe(Effect.ignore);
  },
);
