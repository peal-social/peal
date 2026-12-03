import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { Standing } from "./Standing.ts";

/**
 * The account was turned back on. `reconnectNeeded` says that its token
 * stopped working or ran out while it was off, so a member must connect
 * it again before anything goes out.
 */
export class AccountEnabled extends Domain.Event("AccountEnabled", {
  workspaceId: WorkspaceId,
  platform: Platform,
  reconnectNeeded: Schema.Boolean,
}) {}

/** Turn an account that was turned off back on. */
export class EnableAccount extends Domain.Command(
  "EnableAccount",
  {
    middleware: [Session, Audited],
    input: { accountId: SocialAccountId },
    events: [AccountEnabled],
    rejects: [MissingPermission, AccountNotFound],
    reply: Standing,
  },
  {
    description:
      "Turns an account that was turned off back on. One whose token stopped working or ran out meanwhile then asks to be reconnected. One already on records nothing. Needs social-accounts:connect.",
  },
) {}
