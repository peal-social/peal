import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Week } from "../Digest/Week.ts";
import { EmailId } from "../Email/Email.id.ts";
import { Locale } from "../Locale.ts";
import { Kind } from "../Notice/Kind.ts";
import { NoticeId } from "../Notice/Notice.id.ts";
import { Deferred } from "./Deferred.rejection.ts";
import { PartlySent } from "./PartlySent.rejection.ts";
import { Refused } from "./Refused.rejection.ts";
import { WelcomeOff } from "./WelcomeOff.rejection.ts";

/** A notice as an email tells it: what happened, in which workspace. */
export const Told = Schema.Struct({ noticeId: NoticeId, workspaceId: WorkspaceId, kind: Kind });
export type Told = typeof Told.Type;

/**
 * The mail transport, with Peal's emails written in the reader's language.
 * The model names the person by id; the adapter reads their address and
 * name from the account system as it sends, writes the email from
 * `peal-emails` with what the other models hold then (a workspace's name, an
 * social account's handle, a post's link), and sends it through the transport
 * (Resend's API, or SMTP) with `idempotencyKey`, the same on every try, so a
 * transport that keeps keys sends it once. Nothing it reads is returned.
 */
export class Mailer extends Domain.ExternalSystem(
  "Mailer",
  {
    /**
     * One email telling one person one notice or several, gathered in a
     * window. An adapter that sends them in several messages, and has some
     * taken before the transport refuses the next, answers `PartlySent`,
     * so no later try repeats them.
     */
    notices: {
      args: {
        emailId: EmailId,
        userId: UserId,
        locale: Locale,
        notices: Schema.Array(Told),
        idempotencyKey: Schema.String,
      },
      success: {},
      error: [Deferred, Refused, PartlySent],
    },
    /**
     * A person's weekly digest of `week`, in every workspace whose posts
     * they may read now: `Empty` when none has news, and nothing is sent.
     * `generation` is the digest's, which its unsubscribe link names.
     */
    digest: {
      args: {
        userId: UserId,
        locale: Locale,
        week: Week,
        generation: Schema.Int,
        idempotencyKey: Schema.String,
      },
      success: Schema.Literals(["Sent", "Empty"]),
      error: [Deferred, Refused],
    },
    /** A new account's welcome, from the person who signs it; `WelcomeOff` where nobody is set to. */
    welcome: {
      args: { userId: UserId, locale: Locale, idempotencyKey: Schema.String },
      success: {},
      error: [Deferred, Refused, WelcomeOff],
    },
  },
  {
    description:
      "Writes Peal's emails in the reader's language and sends them, to the address the reader has now.",
  },
) {}
