import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
          yield* Match.valueTags(event, {
            NoticeIssued: (e) =>
              index.issue([
                {
                  noticeId: key.id,
                  workspaceId: e.workspaceId,
                  kind: e.kind,
                  issuedAt: e.issuedAt,
                },
              ]),
            NoticeAddressed: (e) =>
              index.address(
                key.id,
                e.readers.map((reader) => reader.userId),
              ),
            NoticeResolved: () => index.resolve(key.id),
            NoticeExpired: () => index.remove(key.id),
          });
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) if (after === undefined) yield* index.remove(key.id);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
