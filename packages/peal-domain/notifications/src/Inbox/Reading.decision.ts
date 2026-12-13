import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { isReader, Notice } from "../Notice/Notice.aggregate.ts";
import { owner } from "../Owner.ts";
import { Inbox } from "./Inbox.aggregate.ts";
import { MarkRead, NoticeRead } from "./MarkRead.command.ts";
import { hasRead } from "./Marks.ts";
import { NoticeNotFound } from "./NoticeNotFound.rejection.ts";

/**
 * Mark a notice read, read against the notice itself: only one the person
 * was told, and once.
 */
export class Reading extends Domain.Decision(MarkRead, {
  reads: { inbox: Inbox, notice: Notice },
  keyOf: (cmd: MarkRead) => ({ inbox: cmd.userId, notice: cmd.noticeId }),
  decide: Effect.fn(function* ({ inbox, notice }, cmd) {
    yield* owner(cmd.userId, true);
    const s = notice.state;
    if (s._tag !== "Issued" || !isReader(s, cmd.userId)) {
      return yield* NoticeNotFound.make({ noticeId: cmd.noticeId });
    }

    if (hasRead(inbox.state, cmd.noticeId, s.issuedAt)) return [];
    return [inbox.record(NoticeRead.make({ noticeId: cmd.noticeId, issuedAt: s.issuedAt }))];
  }),
  reply: ({ inbox }) => ({ readUpTo: inbox.readUpTo, read: inbox.read }),
}) {}
