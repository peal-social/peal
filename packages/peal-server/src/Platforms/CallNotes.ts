import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Unavailable } from "./Refusal/Unavailable.ts";

/**
 * What a multi-step publish noted of its progress, under the call's
 * idempotency key, so a run that stops in the middle finds it again in
 * `resume`: the id a platform gave the post while it processes it (TikTok's
 * `publish_id`), or that the step that makes it visible was about to go.
 * The old server's journal kept this as the call's `progress`; the
 * publishing model keeps no adapter's steps, so the adapters keep them
 * here. Ids and step names only, never content, a token or an address.
 *
 * A note lasts {@link noteLifetime}, well past any resume: the publishing
 * model resumes a call it dispatched within the same round. Postgres in
 * the server (`platforms.call_notes`), memory in tests and the local entry.
 */
export class CallNotes extends Context.Service<
  CallNotes,
  {
    /** Keeps `note` under the key, replacing an earlier one. Unavailable when the store did not answer. */
    readonly note: (idempotencyKey: string, note: string) => Effect.Effect<void, Unavailable>;
    /** The note under the key, if one is kept and has not expired. */
    readonly read: (idempotencyKey: string) => Effect.Effect<Option.Option<string>, Unavailable>;
  }
>()("Peal/Platforms/CallNotes") {}

/** How long a note is kept. */
export const noteLifetime = Duration.days(7);

/** The notes in memory, fresh each time the Layer is built. */
export const MemoryCallNotes = Layer.sync(CallNotes, () => {
  const notes = new Map<string, { readonly note: string; readonly expiresAt: DateTime.Utc }>();
  return CallNotes.of({
    note: (idempotencyKey, note) =>
      Effect.map(
        DateTime.now,
        (now) =>
          void notes.set(idempotencyKey, {
            note,
            expiresAt: DateTime.addDuration(now, noteLifetime),
          }),
      ),
    read: (idempotencyKey) =>
      Effect.map(DateTime.now, (now) => {
        const found = notes.get(idempotencyKey);
        return found === undefined || DateTime.isLessThanOrEqualTo(found.expiresAt, now)
          ? Option.none()
          : Option.some(found.note);
      }),
  });
});

/** A store that does not answer: what a note's failure is, nothing having been sent. */
export const notesDown = Unavailable.make({ code: "callNotes" });
