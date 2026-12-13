import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CallNotes, MemoryCallNotes } from "../CallNotes.ts";
import type { Unavailable } from "../Refusal/Unavailable.ts";

/**
 * Where one call's resumable upload stands, by the call's idempotency key:
 * the session YouTube opened (its `upload_id`; the address is rebuilt
 * from it, never kept), the file's size, whether its last part ever left
 * (the video may exist from then on), the video it made, and whether its
 * thumbnail was set.
 */
export interface UploadSession {
  readonly uploadId: string | null;
  readonly byteSize: number;
  readonly finalPartSent: boolean;
  readonly videoId: string | null;
  readonly thumbnailSet: boolean;
}

const Note = Schema.Struct({
  youtubeUpload: Schema.Struct({
    uploadId: Schema.NullOr(Schema.String),
    byteSize: Schema.Finite,
    finalPartSent: Schema.Boolean,
    videoId: Schema.NullOr(Schema.String),
    thumbnailSet: Schema.Boolean,
  }),
});
const NoteJson = Schema.fromJsonString(Note);
const decodeNote = Schema.decodeUnknownOption(NoteJson);
/** A note always encodes: a failure is a defect. */
const encodeNote = (note: typeof Note.Type) =>
  Schema.encodeEffect(NoteJson)(note).pipe(Effect.orDie);

/** The session's address, from its id: on Google's upload host, as YouTube gave it. */
export const sessionUrlOf = (uploadId: string) => {
  const url = new URL("https://www.googleapis.com/upload/youtube/v3/videos");
  url.search = new URLSearchParams({ uploadType: "resumable", upload_id: uploadId }).toString();
  return url;
};

/**
 * YouTube's resumable uploads, journaled before any byte goes, so a run
 * that stopped, or a resume on another runner, asks the session where it
 * stands instead of uploading the video twice: a note under the call's
 * key in the adapters' `CallNotes` (ids, a size and flags only). A
 * journal that does not answer sends nothing more.
 */
export class UploadJournal extends Context.Service<
  UploadJournal,
  {
    readonly find: (
      idempotencyKey: string,
    ) => Effect.Effect<Option.Option<UploadSession>, Unavailable>;
    /** Records a session opened for the file. */
    readonly open: (
      idempotencyKey: string,
      session: { readonly uploadId: string; readonly byteSize: number },
    ) => Effect.Effect<void, Unavailable>;
    /** Records, before it leaves, that the last part is about to go. */
    readonly finalPartSent: (idempotencyKey: string) => Effect.Effect<void, Unavailable>;
    /** Records the video made; its session is forgotten. */
    readonly made: (idempotencyKey: string, videoId: string) => Effect.Effect<void, Unavailable>;
    readonly thumbnailSet: (idempotencyKey: string) => Effect.Effect<void, Unavailable>;
  }
>()("Peal/Platforms/YouTube/UploadJournal") {}

/** The journal over the adapters' call notes. */
export const UploadJournalLive = Layer.effect(
  UploadJournal,
  Effect.gen(function* () {
    const notes = yield* CallNotes;

    const find = (key: string) =>
      Effect.map(notes.read(key), (note) =>
        Option.map(Option.flatMap(note, decodeNote), ({ youtubeUpload }) => youtubeUpload),
      );
    const write = (key: string, session: UploadSession) =>
      encodeNote({ youtubeUpload: session }).pipe(Effect.flatMap((text) => notes.note(key, text)));
    const update = (key: string, change: (session: UploadSession) => UploadSession) =>
      Effect.flatMap(find(key), (found) =>
        Option.isSome(found) ? write(key, change(found.value)) : Effect.void,
      );
    return UploadJournal.of({
      find,
      open: (key, { uploadId, byteSize }) =>
        write(key, {
          uploadId,
          byteSize,
          finalPartSent: false,
          videoId: null,
          thumbnailSet: false,
        }),
      finalPartSent: (key) => update(key, (session) => ({ ...session, finalPartSent: true })),
      made: (key, videoId) => update(key, (session) => ({ ...session, videoId, uploadId: null })),
      thumbnailSet: (key) => update(key, (session) => ({ ...session, thumbnailSet: true })),
    });
  }),
);

/** The journal in memory, over notes of its own: tests. */
export const MemoryUploadJournal = UploadJournalLive.pipe(Layer.provide(MemoryCallNotes));
