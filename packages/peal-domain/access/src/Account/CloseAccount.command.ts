import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A person asked to close their account: it is being forgotten. */
export class AccountClosing extends Domain.Event("AccountClosing", {}) {}

/** The account is closed: every model forgot the person, sign-in included. */
export class AccountClosed extends Domain.Event("AccountClosed", {}) {}

/**
 * The account could not close: it is the only owner of a workspace others
 * use (`workspaceIds`), which must first get another owner. Nothing was
 * forgotten.
 */
export class ClosureRefused extends Domain.Event("ClosureRefused", {
  reason: Schema.Literals(["lastOwner"]),
  workspaceIds: Schema.Array(WorkspaceId),
}) {}

/** Someone else's account: a person closes only their own. */
export class NotYourAccount extends Domain.Rejection(
  "NotYourAccount",
  {},
  { httpApiStatus: 403, description: "A person closes only their own account." },
) {}

/**
 * Close one's own account, in one's own session: the workspaces one alone
 * belongs to are deleted, one leaves the others, which keep what one wrote
 * without one's name, and sign-in forgets one. Refused, later, while one
 * is the only owner of a workspace others use.
 */
export class CloseAccount extends Domain.Command(
  "CloseAccount",
  {
    middleware: [Session, Audited],
    input: { userId: UserId },
    events: [AccountClosing],
    rejects: [NotSignedIn, PersonRequired, NotYourAccount],
    reply: { closing: Schema.Boolean },
  },
  {
    description:
      "Closes your own account, in your own session: the workspaces you alone belong to are deleted, you leave the others, which keep what you wrote without your name, and you can no longer sign in. Refused while you are the only owner of a workspace others use.",
  },
) {}

/** Record how a closing ended: the account closed, or the closing refused. Sent by its run; never refused. */
export class EndClosing extends Domain.Command(
  "EndClosing",
  {
    input: {
      userId: UserId,
      outcome: Schema.Literals(["closed", "lastOwner"]),
      /** For `lastOwner`: the workspaces the person is the only owner of, which others use. */
      workspaceIds: Schema.Array(WorkspaceId),
    },
    events: [AccountClosed, ClosureRefused],
  },
  { description: "Records how an account's closing ended." },
) {}
