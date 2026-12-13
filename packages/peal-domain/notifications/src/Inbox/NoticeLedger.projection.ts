import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { NoticeAddressed } from "../Notice/AddressNotice.command.ts";
import { NoticeExpired } from "../Notice/ExpireNotice.command.ts";
import { NoticeIssued } from "../Notice/IssueNotice.command.ts";
import { Notice } from "../Notice/Notice.aggregate.ts";
import { NoticeResolved } from "../Notice/ResolveNotice.command.ts";
import { NoticeIndex } from "./NoticeIndex.ts";

/** Every notice and who it was told to, in the index outside the model. */
export class NoticeLedger extends Domain.Projection(
  "NoticeLedger",
  {
    from: [Notice],
    key: Notice,
    on: [NoticeIssued, NoticeAddressed, NoticeResolved, NoticeExpired],
  },
  { description: "Every notice and its readers, for each person's list." },
) {}

/**
 * Writes each notice and its readers' rows, each write safe to repeat, and
 * removes a notice's rows when it expires or `DropNotice` removes it.
 */
export const NoticeLedgerLive = NoticeLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* NoticeIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          switch (event._tag) {
            case "NoticeIssued":
              yield* index.issue([
                {
                  noticeId: key.id,
                  workspaceId: event.workspaceId,
                  kind: event.kind,
                  issuedAt: event.issuedAt,
                },
              ]);
              break;
            case "NoticeAddressed":
              yield* index.address(
                key.id,
                event.readers.map((reader) => reader.userId),
              );
              break;
            case "NoticeResolved":
              yield* index.resolve(key.id);
              break;
            case "NoticeExpired":
              yield* index.remove(key.id);
              break;
          }
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) if (after === undefined) yield* index.remove(key.id);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
