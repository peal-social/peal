import { Context, DateTime, Effect } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

// The ids the web app makes for the agent model: a conversation's, before
// its first message, and each message's, a UUIDv7 so messages order by id
// (the model's `MessageId`). A message sent again keeps its id, so the
// session reads it once.

const hex = (bytes: Uint8Array): string =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * Source of ten random bytes for agent UUIDv7 generation. Override via
 * `Layer.succeed(AgentRandomBytes, ...)` alongside `TestClock` in tests so
 * generated ids are fully deterministic.
 */
export const AgentRandomBytes = Context.Reference<Effect.Effect<Uint8Array>>(
  "@peal/web/AgentRandomBytes",
  {
    defaultValue: () => Effect.sync(() => SecureRandom.randomBytesUnsafe(10)),
  },
);

/**
 * A UUIDv7 for an instant (milliseconds since the epoch) and ten random
 * bytes: the instant first, so ids made later sort after.
 */
export const uuidV7Of = (millis: number, random: Uint8Array): string => {
  const bytes = new Uint8Array(16);
  let time = Math.max(0, Math.floor(millis));

  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = time % 256;
    time = Math.floor(time / 256);
  }

  bytes.set(random.subarray(0, 10), 6);
  // The version (7) and the variant (10xx), as RFC 9562 sets them: the
  // high bits replaced, the low ones kept.
  bytes[6] = 0x70 + ((bytes[6] ?? 0) % 16);
  bytes[8] = 0x80 + ((bytes[8] ?? 0) % 64);

  const text = hex(bytes);

  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
};

const nextUuidV7: Effect.Effect<string> = Effect.gen(function* generateUuidV7() {
  const millis = DateTime.toEpochMillis(yield* DateTime.now);
  const drawRandom = yield* AgentRandomBytes;
  const random = yield* drawRandom;

  return uuidV7Of(millis, random);
});

/** A new message's id, using Effect's `Clock` so tests can drive it with `TestClock`. */
export const newMessageId = (): Effect.Effect<string> => nextUuidV7;

/** A new conversation's id, using Effect's `Clock` so tests can drive it with `TestClock`. */
export const newConversationId = (): Effect.Effect<string> => nextUuidV7;

/** A new skill's id: its author's, chosen once, using Effect's `Clock`. */
export const newSkillId = (): Effect.Effect<string> => nextUuidV7;

/** The desk of a person in a workspace, as the model keys their lists. */
export const deskOf = (workspaceId: string, userId: string): string => `${workspaceId}/${userId}`;
