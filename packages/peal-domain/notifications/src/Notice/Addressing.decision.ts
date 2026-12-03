import * as Domain from "@alchemy.run/domain";
import { defaultEmail, emailedTo } from "../Preferences/Email.ts";
import { Preferences } from "../Preferences/Preferences.aggregate.ts";
import { AddressNotice, NoticeAddressed } from "./AddressNotice.command.ts";
import { recipientsOf } from "./Audience.ts";
import { Notice } from "./Notice.aggregate.ts";

/**
 * Who a notice is for, decided with each candidate's choices as they stand
 * when it is told: whether they hear of every post, and whether they want
 * its email. Every reader sees it in the app; the email is decided again
 * when it goes (`SendEmail`). A notice resolved before it is addressed
 * still reaches the app, read, and emails nobody.
 */
export class Addressing extends Domain.Decision(AddressNotice, {
  reads: { notice: Notice, preferences: Preferences },
  keyOf: (cmd: AddressNotice) => ({
    notice: cmd.noticeId,
    preferences: cmd.members.map((member) => member.userId),
  }),
  decide: ({ notice, preferences }, cmd) => {
    const s = notice.state;
    if (s._tag !== "Issued" || s.readers !== null) return [];
    const choicesOf = (userId: string) => preferences.find((p) => p.id === userId)?.state;
    const told = recipientsOf(
      s.kind,
      s.audience,
      cmd.members.map((member) => ({
        userId: member.userId,
        mayAct: member.mayAct,
        followsEveryPost: choicesOf(member.userId)?.everyPost ?? false,
      })),
    );
    const readers = cmd.members
      .filter((member) => told.includes(member.userId))
      .map((member) => ({
        userId: member.userId,
        email:
          s.resolvedAt === null &&
          emailedTo(choicesOf(member.userId)?.email ?? defaultEmail, s.kind, member.mayReconnect),
      }));
    return [notice.record(NoticeAddressed.make({ readers }))];
  },
}) {}
