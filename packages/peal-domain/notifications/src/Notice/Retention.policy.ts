import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { ExpireNotice, keep, NoticeExpired } from "./ExpireNotice.command.ts";
import { NoticeIssued } from "./IssueNotice.command.ts";
import { Notice } from "./Notice.aggregate.ts";
import { Tombstone } from "./Tombstone.compaction.ts";

/** The deadline that ends a notice's retention: one per notice. */
export const expiryCommandId = (noticeId: string) => `expire:${noticeId}`;

/**
 * A notice is kept `keep`, then becomes a tombstone: whenever one is asked
 * for, arm its expiry, a deadline per notice and no sweep; once it
 * expired, compact its history to the tombstone, so its log holds nothing
 * of what it told nor to whom, and `IssueNotice` on its id still records
 * nothing. The command id names the notice, so a policy run twice arms one
 * deadline; compacting twice gives the same tombstone.
 */
export class Retention extends Domain.Policy(
  "Retention",
  { from: Notice, on: [NoticeIssued, NoticeExpired] },
  { description: "Ends each notice's retention after its time, keeping only that it was told." },
) {}

export const RetentionLive = Retention.toLayer(
  Effect.gen(function* () {
    const notices = yield* Notice;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "NoticeIssued") {
        yield* notices.schedule(ExpireNotice.make({ noticeId: source.id }), {
          at: DateTime.addDuration(event.issuedAt, keep),
          commandId: expiryCommandId(source.id),
        });
        return;
      }
      yield* notices.compact(source, Tombstone).pipe(Effect.orDie);
    });
  }),
);
