import { Effect, Option, Schema } from "effect";
import { dropWorkspaceKeyEffect, personKeyOf } from "#auth/person-storage.ts";
import type { KeptFor } from "#auth/person-storage.ts";
import { BrowserStorage } from "#browser/storage.ts";
import type { StudioEdit } from "#studio/edit-document.ts";

// The editor keeps the person's work in this browser, per person and
// workspace (`#auth/person-storage.ts`), so a reload, a visit to another
// page or signing out and back in loses nothing, and nobody else signed
// in on the same browser loads it. Library files are kept by name
// (`peal:media/<id>`), never by address, which lasts an hour.

/** Where the person's draft of a workspace is kept in `localStorage`. */
export const draftKeyOf = (owner: KeptFor): string => personKeyOf("studio-draft", owner);

// What a draft's document must look like for the editor to read it: an
// output and tracks. The SDK checks the rest against Shotstack's schema
// when it loads it, and the editor starts afresh when it refuses.
const isDocument = Schema.is(
  Schema.Struct({
    output: Schema.Record(Schema.String, Schema.Unknown),
    timeline: Schema.Struct({
      tracks: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  }),
);

// The document kept whole, every field the check does not name included.
const StudioEditSchema = Schema.declare((input): input is StudioEdit => isDocument(input));

const DraftSchema = Schema.fromJsonString(
  Schema.Struct({ edit: StudioEditSchema, version: Schema.Literal(1) }),
);

const decodeDraft = Schema.decodeUnknownOption(DraftSchema);

/** The draft a stored text holds, or none when it is not one. */
export const draftOf = (stored: string | null): Option.Option<StudioEdit> =>
  stored === null ? Option.none() : decodeDraft(stored).pipe(Option.map(({ edit }) => edit));

/** The text a draft is stored as. */
export const storedDraftOf = (edit: StudioEdit): string => JSON.stringify({ edit, version: 1 });

/**
 * The person's draft of the workspace in this browser, or none. A draft
 * an older page kept under the workspace alone is dropped, never read.
 */
export const readDraftEffect = (
  owner: KeptFor,
): Effect.Effect<Option.Option<StudioEdit>, never, BrowserStorage> =>
  Effect.gen(function* read() {
    yield* dropWorkspaceKeyEffect("studio-draft", owner.workspaceId);

    const { local } = yield* BrowserStorage;
    const raw = yield* local.get(draftKeyOf(owner)).pipe(Effect.orElseSucceed(() => undefined));

    return draftOf(raw ?? null);
  });

/** Keeps the person's draft in this browser, when the browser lets it. */
export const writeDraftEffect = (
  owner: KeptFor,
  edit: StudioEdit,
): Effect.Effect<void, never, BrowserStorage> =>
  Effect.gen(function* write() {
    const { local } = yield* BrowserStorage;

    yield* local.set(draftKeyOf(owner), storedDraftOf(edit)).pipe(Effect.ignore);
  });

/** Forgets the person's draft of the workspace in this browser. */
export const clearDraftEffect = (owner: KeptFor): Effect.Effect<void, never, BrowserStorage> =>
  Effect.gen(function* clear() {
    const { local } = yield* BrowserStorage;

    yield* local.remove(draftKeyOf(owner)).pipe(Effect.ignore);
  });
