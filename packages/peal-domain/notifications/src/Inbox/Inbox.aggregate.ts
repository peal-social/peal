import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { ForgetPerson, PersonForgotten } from "../Erasure/ForgetPerson.command.ts";
import { owner } from "../Owner.ts";
import { AllRead, MarkAllRead } from "./MarkAllRead.command.ts";
import { NoticeRead } from "./MarkRead.command.ts";
import { Marks } from "./Marks.ts";

/** What the person read, and whether they were forgotten. */
export const InboxState = Schema.Struct({ ...Marks.fields, forgotten: Schema.Boolean });
export type InboxState = typeof InboxState.Type;

/**
 * One person's notices, across their workspaces, keyed by their user id:
 * what they read. Which notices they were told is each notice's own; the
 * `NoticeIndex` lists them.
 */
export class Inbox extends Domain.Aggregate("Inbox", {
  id: UserId,
  state: InboxState,
  initial: { readUpTo: null, read: [], forgotten: false },
  commands: [MarkAllRead, ForgetPerson],
  events: [NoticeRead],
  keyOf: (command) => command.userId,
  decide: {
    MarkAllRead: Effect.fn(function* (_, cmd, { now }) {
      yield* owner(cmd.userId, true);

      return [AllRead.make({ upTo: now })];
    }),
    ForgetPerson: (s) => (s.forgotten ? [] : [PersonForgotten.make()]),
  },
  evolve: {
    NoticeRead: (s, e) => ({
      ...s,
      forgotten: false,
      read: [...s.read, { noticeId: e.noticeId, issuedAt: e.issuedAt }],
    }),
    AllRead: (s, e) => ({
      ...s,
      forgotten: false,
      readUpTo: e.upTo,
      read: s.read.filter((mark) => DateTime.isGreaterThan(mark.issuedAt, e.upTo)),
    }),
    PersonForgotten: () => ({ readUpTo: null, read: [], forgotten: true }),
  },
  reply: { MarkAllRead: (s) => ({ readUpTo: s.readUpTo, read: s.read }) },
}) {}
