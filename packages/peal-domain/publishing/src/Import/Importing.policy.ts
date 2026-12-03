import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { sendOnBehalf } from "../Post/Behalf.ts";
import type { Members } from "../Post/Members.external.ts";
import { planOf } from "./Batch.ts";
import { Import } from "./Import.aggregate.ts";
import { ImportAccepted } from "./ImportPosts.command.ts";
import { RecordRow, RowRejection } from "./RecordRow.command.ts";

/**
 * Whenever an import is accepted, send its rows in order, each as one post
 * is sent on the importer's behalf, as they are now (`sendOnBehalf`): the
 * plan's room goes to the first rows, and each row's post is compared with
 * those sent before it. A row is sent under the command id its key derives
 * (`send:<workspace>:<key>`), so a run that comes back answers the post
 * the first made and makes no other; a row already recorded is skipped.
 * What `SendPost` refuses is recorded with the row, and the rows after it
 * are sent all the same. Once the importer is no longer a member, the rows
 * left are refused `StarterGone`.
 */
export class Importing extends Domain.Policy(
  "Importing",
  { from: Import, on: [ImportAccepted] },
  {
    description: "Sends an accepted import's rows in order, as whoever imported it, each row once.",
  },
) {}

/** The runtime's context, which every external system's call needs and the platform provides each run. */
type Runtime = Effect.Services<ReturnType<(typeof Members)["Service"]["now"]>>;

const isRowRejection = Schema.is(RowRejection);

export const ImportingLive = Importing.toLayer(
  Effect.gen(function* () {
    const imports = yield* Import;
    const reach =
      yield* Effect.context<Exclude<Effect.Services<ReturnType<typeof sendOnBehalf>>, Runtime>>();

    return Effect.fn(function* ({ source, event, envelope }) {
      const planned = planOf(event.workspaceId, event.importKey, event.csv);
      if (Result.isFailure(planned)) return;
      let gone = false;
      for (const row of planned.success) {
        if (row._tag !== "Read") continue;
        const state = yield* imports.get(source);
        if (
          state.progress._tag !== "Accepted" ||
          state.progress.outcomes.some((each) => each.row === row.row)
        )
          continue;
        const record = (rejection: RowRejection | null) =>
          imports.send(
            RecordRow.make({
              importId: source.id,
              row: row.row,
              postId: row.command.postId,
              rejection,
            }),
          );
        if (gone) {
          yield* record({ _tag: "StarterGone" });
          continue;
        }
        const sent = yield* sendOnBehalf(
          event.workspaceId,
          event.starter,
          row.command,
          row.commandId,
          envelope.at,
        ).pipe(Effect.provide(reach));
        if (sent._tag === "Gone") {
          gone = true;
          yield* record({ _tag: "StarterGone" });
        } else if (sent._tag === "Sent") {
          yield* record(null);
        } else {
          // A refusal the row cannot name is a defect of the model, never a silent success.
          if (!isRowRejection(sent.rejection)) return yield* Effect.die(sent.rejection);
          yield* record(sent.rejection);
        }
      }
    });
  }),
);
