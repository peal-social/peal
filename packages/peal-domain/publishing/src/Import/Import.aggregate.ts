import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { starterOf } from "../Feeds/Reading.ts";
import { createPosts } from "../Permissions.ts";
import { sha256 } from "../Post/Sha256.ts";
import { planOf, type PlannedRow, repeatsWithin } from "./Batch.ts";
import { ImportId, importIdOf } from "./Import.id.ts";
import {
  ImportAccepted,
  ImportKeyReused,
  ImportPosts,
  ImportUnreadable,
  RowsRepeat,
  RowsUnreadable,
} from "./ImportPosts.command.ts";
import { Progress, progressFold } from "./ImportState.ts";
import { RecordRow, RowRefused, RowSent } from "./RecordRow.command.ts";

export const ImportRecord = Schema.Struct({
  progress: Progress,
  digest: Schema.NullOr(Schema.String),
});
export type ImportRecord = typeof ImportRecord.Type;

type Read = Extract<PlannedRow, { readonly _tag: "Read" }>;
type Unreadable = Extract<PlannedRow, { readonly _tag: "Unreadable" }>;

/**
 * The rows of a file that can be imported: every one read, none repeating
 * an earlier one at `now`; otherwise why nothing is.
 */
export const admitted = (
  planned: ReturnType<typeof planOf>,
  now: Parameters<typeof repeatsWithin>[1],
): Result.Result<ReadonlyArray<Read>, ImportUnreadable | RowsUnreadable | RowsRepeat> => {
  if (Result.isFailure(planned))
    return Result.fail(ImportUnreadable.make({ fault: planned.failure }));
  const unreadable = planned.success.filter((row): row is Unreadable => row._tag === "Unreadable");
  if (unreadable.length > 0) {
    return Result.fail(
      RowsUnreadable.make({
        rows: unreadable.map(({ row, problems, cellCount }) => ({
          row,
          problems: [...problems],
          cellCount,
        })),
      }),
    );
  }
  const read = planned.success.filter((row): row is Read => row._tag === "Read");
  const repeated = repeatsWithin(
    read.map(({ item }) => item),
    now,
  );
  if (repeated.length > 0) {
    return Result.fail(
      RowsRepeat.make({
        rows: repeated.map(({ index, earlier, socialAccountIds }) => ({
          row: read[index]?.row ?? index + 1,
          earlier: read[earlier]?.row ?? earlier + 1,
          socialAccountIds: [...socialAccountIds],
        })),
      }),
    );
  }
  return Result.succeed(read);
};

/**
 * One CSV import of a workspace, by its idempotency key: the file taken
 * once, then each row's outcome as `Importing` sends it. A key names one
 * file: sent again, the same file is answered, another refused.
 */
export class Import extends Domain.Aggregate(
  "Import",
  {
    id: ImportId,
    state: ImportRecord,
    initial: { progress: { _tag: "Absent" }, digest: null },
    commands: [ImportPosts, RecordRow],
    keyOf: (command) =>
      command._tag === "RecordRow"
        ? command.importId
        : importIdOf(command.workspaceId, command.importKey),
    decide: {
      ImportPosts: Effect.fn(function* (s, cmd, { now }) {
        const actor = yield* memberWith(createPosts, cmd.workspaceId);
        const importId = importIdOf(cmd.workspaceId, cmd.importKey);
        const digest = sha256(cmd.csv);
        if (s.progress._tag === "Accepted") {
          return s.digest === digest ? [] : yield* ImportKeyReused.make({ importId });
        }
        const rows = admitted(planOf(cmd.workspaceId, cmd.importKey, cmd.csv), now);
        if (Result.isFailure(rows)) return yield* rows.failure;

        return [
          ImportAccepted.make({
            workspaceId: cmd.workspaceId,
            importKey: cmd.importKey,
            csv: cmd.csv,
            digest,
            starter: starterOf(actor),
            rows: rows.success.length,
          }),
        ];
      }),
      RecordRow: (s, cmd) => {
        if (
          s.progress._tag !== "Accepted" ||
          s.progress.outcomes.some((each) => each.row === cmd.row)
        )
          return [];
        return [
          cmd.rejection === null
            ? RowSent.make({ row: cmd.row, postId: cmd.postId })
            : RowRefused.make({ row: cmd.row, postId: cmd.postId, rejection: cmd.rejection }),
        ];
      },
    },
    evolve: {
      ImportAccepted: (_, e, { at }) => ({
        progress: progressFold.ImportAccepted({ _tag: "Absent" }, e, at),
        digest: e.digest,
      }),
      RowSent: (s, e) => ({ ...s, progress: progressFold.RowSent(s.progress, e) }),
      RowRefused: (s, e) => ({ ...s, progress: progressFold.RowRefused(s.progress, e) }),
    },
    reply: {
      ImportPosts: (s) =>
        s.progress._tag === "Accepted"
          ? {
              importId: importIdOf(s.progress.workspaceId, s.progress.importKey),
              rows: s.progress.rows,
            }
          : { importId: ImportId.make(`import-${"0".repeat(32)}`), rows: 0 },
    },
  },
  {
    description:
      "One CSV import of a workspace, by its key: the file taken once, and what became of each row.",
  },
) {}
