import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NoticeIndex } from "../Inbox/NoticeIndex.ts";
import { Notice } from "../Notice/Notice.aggregate.ts";
import { NoticeId } from "../Notice/Notice.id.ts";
import { DropNotice } from "./DropNotice.rewrite.ts";

/**
 * Removes an erased workspace's notices: `list` reads them from the index,
 * then `drop/<id>` removes each, with its rows. A notice of the workspace
 * asked for after the list was read is told as any other: the models that
 * ask stop with the workspace.
 */
export class EraseNotices extends Domain.Saga(
  "EraseNotices",
  { key: WorkspaceId, input: {} },
  { description: "Removes every notice of an erased workspace." },
) {}

export const EraseNoticesLive = EraseNotices.toLayer(
  Effect.gen(function* () {
    const index = yield* NoticeIndex;
    const notices = yield* Notice;

    return Effect.fn(function* ({ key }) {
      const ids = yield* Activity.make({
        name: "list",
        success: Schema.Array(NoticeId),
        execute: index.ofWorkspace(key),
      });
      for (const noticeId of ids) {
        yield* Activity.make({
          name: `drop/${noticeId}`,
          execute: notices
            .rewrite(noticeId, DropNotice.make())
            .pipe(Effect.flatMap(notices.rewritten), Effect.orDie),
        });
      }
    });
  }),
);
