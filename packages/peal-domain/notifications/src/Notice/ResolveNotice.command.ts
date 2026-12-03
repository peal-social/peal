import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { NoticeId } from "./Notice.id.ts";

/** Someone dealt with what the notice tells: it reads as read for everyone, and its emails not sent are dropped. */
export class NoticeResolved extends Domain.Event("NoticeResolved", {
  resolvedAt: Schema.DateTimeUtc,
}) {}

/**
 * Say the fact a notice tells was dealt with, as publishing does once a
 * member confirms or retries a post that may not have gone out. Resolved
 * before it was asked for, the notice is then never told. Never refused;
 * resolved once.
 */
export class ResolveNotice extends Domain.Command(
  "ResolveNotice",
  { input: { noticeId: NoticeId }, events: [NoticeResolved] },
  {
    description:
      "Marks a notice read for everyone and drops its emails not sent: what it tells was dealt with.",
  },
) {}
