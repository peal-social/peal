import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { NoticeId } from "./Notice.id.ts";

/** A member told of a notice, and whether its email was wanted when it was told. */
export const Reader = Schema.Struct({ userId: UserId, email: Schema.Boolean });
export type Reader = typeof Reader.Type;

/**
 * A member who may read what a notice is about, as the members' directory
 * answered: whether they may act on it, and may reconnect its social account.
 */
export const Member = Schema.Struct({
  userId: UserId,
  mayAct: Schema.Boolean,
  mayReconnect: Schema.Boolean,
});
export type Member = typeof Member.Type;

/** The notice's readers are known: each sees it in the app, and those marked are emailed. */
export class NoticeAddressed extends Domain.Event("NoticeAddressed", {
  readers: Schema.Array(Reader),
}) {}

/**
 * Settle who a notice is for, from the workspace's members who may read
 * what it is about, their choices and its audience. Sent once per notice by
 * the `Recipients` policy; a notice addressed already, or resolved before,
 * records nothing.
 */
export class AddressNotice extends Domain.Command(
  "AddressNotice",
  {
    input: { noticeId: NoticeId, members: Schema.Array(Member) },
    events: [NoticeAddressed],
  },
  {
    description:
      "Settles who a notice is for and who is emailed, from the workspace's members and their choices.",
  },
) {}
