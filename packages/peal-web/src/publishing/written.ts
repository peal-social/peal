import { Effect, Option, Schema } from "effect";
import { flow } from "effect/Function";
import { Atom } from "effect/reactivity";

// The posts' lists read the publishing model's index, which follows each
// command a moment later: a list read right after a write (the calendar
// the composer opens once a post is scheduled) showed it without the post,
// and never read again. Each of this tab's writes keeps its receipt, by
// stream, and the lists pass them as `atLeast`, so the index holds the
// write before they read it.

/** Where a write landed: its stream and the stream's version after it. */
export interface Write {
  readonly stream: string;
  readonly version: number;
}

/** How many streams a workspace keeps the last write of. */
export const keptWrites = 20;

const CommitSchema = Schema.Struct({
  stream: Schema.String,
  version: Schema.Number,
});

// An aggregate's command answers its stream and version; a decision's,
// every stream it committed to.
const AnswerSchema = Schema.Union([
  Schema.Struct({ commits: Schema.Array(CommitSchema) }),
  CommitSchema,
]);

/**
 * The streams a command's answer says it wrote to, none when it says
 * nothing of them: each command answers its own reply, read here only for
 * the receipt `AnswerSchema` decodes.
 */
export const writtenOf = flow(
  Schema.decodeUnknownOption(AnswerSchema, { onExcessProperty: "ignore" }),
  Option.match({
    onNone: (): readonly Write[] => [],
    onSome: (decoded): readonly Write[] =>
      "commits" in decoded
        ? decoded.commits.map(({ stream, version }) => ({ stream, version }))
        : [{ stream: decoded.stream, version: decoded.version }],
  })
);

/**
 * The writes kept once `added` lands: one per stream, its latest version,
 * the newest last, `keptWrites` at most.
 */
export const withWrites = (
  kept: readonly Write[],
  added: readonly Write[]
): readonly Write[] => {
  const newer = added.filter(
    ({ stream, version }) =>
      !kept.some((write) => write.stream === stream && write.version >= version)
  );

  if (newer.length === 0) {
    return kept;
  }

  return [
    ...kept.filter(
      ({ stream }) => !newer.some((write) => write.stream === stream)
    ),
    ...newer,
  ].slice(-keptWrites);
};

/**
 * This tab's last writes on each workspace's posts, which their lists wait
 * for. Kept alive: the composer writes them while no list reads them, and
 * the registry drops what nothing reads.
 */
export const lastWrites = Atom.family((_workspaceId: string) =>
  Atom.make<readonly Write[]>([]).pipe(Atom.keepAlive)
);

/** A list's options once it waits for `writes`: nothing added while there are none. */
export const waitingFor = (
  writes: readonly Write[]
): { readonly atLeast?: readonly Write[] } =>
  writes.length === 0 ? {} : { atLeast: writes };

/**
 * Keeps what a command's answer says it wrote, for `workspaceId`'s lists:
 * `send(...).pipe(Effect.tap(keepWrites(get, workspaceId)))`.
 */
export const keepWrites = (get: Atom.FnContext, workspaceId: string) =>
  flow(writtenOf, (written) =>
    Effect.sync(() => {
      const kept = lastWrites(workspaceId);

      get.set(kept, withWrites(get(kept), written));
    })
  );
