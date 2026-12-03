import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { Standing } from "./Standing.ts";

/**
 * The account was turned off: nothing goes out or is read through it, and
 * no warning is sent about it. Off is not disconnected: other models keep
 * what they read of it and pass it over.
 */
export class AccountDisabled extends Domain.Event("AccountDisabled", {
  workspaceId: WorkspaceId,
  platform: Platform,
}) {}

/** Turn an account off without disconnecting it. It keeps its token and its place in the plan. */
export class DisableAccount extends Domain.Command(
  "DisableAccount",
  {
    middleware: [Session, Audited],
    input: { accountId: SocialAccountId },
    events: [AccountDisabled],
    rejects: [MissingPermission, AccountNotFound],
    reply: Standing,
  },
  {
    description:
      "Turns an account off: nothing is posted, read or warned about through it until it is turned back on, and it still counts in the plan. One already off records nothing. Needs social-accounts:connect.",
  },
) {}
