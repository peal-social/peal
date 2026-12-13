import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { PersonForgotten } from "../Erasure/ForgetPerson.command.ts";
import { Inbox } from "./Inbox.aggregate.ts";
import { AllRead } from "./MarkAllRead.command.ts";
import { NoticeRead } from "./MarkRead.command.ts";
import { NoticeIndex } from "./NoticeIndex.ts";

/** What each person read, on their rows in the index, and their rows gone once they are forgotten. */
export class ReadLedger extends Domain.Projection(
  "ReadLedger",
  { from: [Inbox], key: Inbox, on: [NoticeRead, AllRead, PersonForgotten] },
  { description: "Marks each person's rows read, and removes them once the person is forgotten." },
) {}

/**
 * Marks rows read, and removes a forgotten person's. `ClearInbox` removes
 * the marks of a person already forgotten, whose rows are gone: its
 * rewrite has nothing left to change.
 */
export const ReadLedgerLive = ReadLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* NoticeIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          yield* Match.valueTags(event, {
            NoticeRead: (e) => index.read(key.id, e.noticeId),
            AllRead: (e) => index.readAll(key.id, e.upTo),
            PersonForgotten: () => index.forget(key.id),
          });
        }
      }),
      rewrite: () => Effect.void,
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
