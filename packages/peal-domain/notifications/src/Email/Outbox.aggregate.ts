import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { NoticeId } from "../Notice/Notice.id.ts";
import { CloseEmail, EmailClosed } from "./CloseEmail.command.ts";
import { EmailId, emailIdOf } from "./Email.id.ts";
import { NoticeQueued, QueueNotice, window } from "./QueueNotice.command.ts";
import { EmailFailed, EmailSent, EmailSkipped, RecordEmail } from "./RecordEmail.command.ts";

/**
 * A person's emails of notices: how many were opened, the one gathering
 * notices now, and those on their way whose run has not ended.
 */
export const OutboxState = Schema.Struct({
  opened: Schema.Int,
  open: Schema.NullOr(
    Schema.Struct({
      emailId: EmailId,
      closesAt: Schema.DateTimeUtc,
      noticeIds: Schema.Array(NoticeId),
    }),
  ),
  sending: Schema.Array(EmailId),
});
export type OutboxState = typeof OutboxState.Type;

/**
 * One person's emails of notices, keyed by their user id: what they are
 * told within a few minutes goes in one email, and each email ends once.
 */
export class Outbox extends Domain.Aggregate("Outbox", {
  id: UserId,
  state: OutboxState,
  initial: { opened: 0, open: null, sending: [] },
  commands: [QueueNotice, CloseEmail, RecordEmail],
  keyOf: (command) => command.userId,
  decide: {
    QueueNotice: (s, cmd, { now }) => {
      if (s.open !== null && s.open.noticeIds.includes(cmd.noticeId)) return [];
      return s.open !== null
        ? [
            NoticeQueued.make({
              noticeId: cmd.noticeId,
              emailId: s.open.emailId,
              closesAt: s.open.closesAt,
              opened: false,
            }),
          ]
        : [
            NoticeQueued.make({
              noticeId: cmd.noticeId,
              emailId: emailIdOf(cmd.userId, s.opened + 1),
              closesAt: DateTime.addDuration(now, window),
              opened: true,
            }),
          ];
    },
    CloseEmail: (s, cmd) =>
      s.open !== null && s.open.emailId === cmd.emailId
        ? [EmailClosed.make({ emailId: cmd.emailId, noticeIds: s.open.noticeIds })]
        : [],
    RecordEmail: (s, cmd) => {
      if (!s.sending.includes(cmd.emailId)) return [];
      const outcome = cmd.outcome;
      if (outcome._tag === "Sent") {
        return [
          EmailSent.make({ emailId: cmd.emailId, sent: outcome.sent, skipped: outcome.skipped }),
        ];
      }
      if (outcome._tag === "Skipped") {
        return [
          EmailSkipped.make({
            emailId: cmd.emailId,
            reason: outcome.reason,
            skipped: outcome.skipped,
          }),
        ];
      }
      return [
        EmailFailed.make({
          emailId: cmd.emailId,
          reason: outcome.reason,
          noticeIds: outcome.noticeIds,
        }),
      ];
    },
  },
  evolve: {
    NoticeQueued: (s, e) => {
      if (e.opened) {
        return {
          ...s,
          opened: s.opened + 1,
          open: { emailId: e.emailId, closesAt: e.closesAt, noticeIds: [e.noticeId] },
        };
      }
      if (s.open !== null) {
        return { ...s, open: { ...s.open, noticeIds: [...s.open.noticeIds, e.noticeId] } };
      }
      return s;
    },
    EmailClosed: (s, e) => ({ ...s, open: null, sending: [...s.sending, e.emailId] }),
    EmailSent: (s, e) => ({ ...s, sending: s.sending.filter((id) => id !== e.emailId) }),
    EmailSkipped: (s, e) => ({ ...s, sending: s.sending.filter((id) => id !== e.emailId) }),
    EmailFailed: (s, e) => ({ ...s, sending: s.sending.filter((id) => id !== e.emailId) }),
  },
}) {}
