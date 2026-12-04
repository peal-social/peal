import { Option, Schema } from "effect";
import { flow } from "effect/Function";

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
  }),
);

/**
 * The writes kept once `added` lands: one per stream, its latest version,
 * the newest last, `keptWrites` at most.
 */
export const withWrites = (kept: readonly Write[], added: readonly Write[]): readonly Write[] => {
  const newer = added.filter(
    ({ stream, version }) =>
      !kept.some((write) => write.stream === stream && write.version >= version),
  );

  if (newer.length === 0) {
    return kept;
  }

  return [
    ...kept.filter(({ stream }) => !newer.some((write) => write.stream === stream)),
    ...newer,
  ].slice(-keptWrites);
};

/** A list's options once it waits for `writes`: nothing added while there are none. */
export const waitingFor = (writes: readonly Write[]): { readonly atLeast?: readonly Write[] } =>
  writes.length === 0 ? {} : { atLeast: writes };
