import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform } from "../Platform.ts";
import { Generation } from "../Token/Generation.ts";
import { TokenIssued } from "../Token/TokenIssued.event.ts";
import { TokenLifetime } from "../Token/TokenLifetime.ts";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { ClaimKey } from "./Claim.id.ts";
import { Profile } from "./Profile.ts";
import { ProfileReceived } from "./ProfileReceived.event.ts";
import { Standing } from "./Standing.ts";

/** The sign-in reached another platform account than the one this account is. */
export class ReconnectMismatch extends Domain.Rejection(
  "ReconnectMismatch",
  { accountId: SocialAccountId },
  {
    httpApiStatus: 409,
    description:
      "The sign-in reached another platform account than the one this account is. Sign in as that one.",
  },
) {}

/**
 * The account was connected again: a new token set, what the platform
 * shows of it now, and maybe another way in (`login`). Its id, its history
 * and its place in the plan stay; one turned off stays off. Other models
 * hear it (a reconnection after a refusal, a permission gained).
 */
export class AccountReconnected extends Domain.Event("AccountReconnected", {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  claim: ClaimKey,
}) {}

/**
 * Connect an account again, after a sign-in reached its platform account:
 * to take a new token after the old one stopped working, or a permission
 * added since. The server sends it once the token set is in the `Tokens`
 * store as `generation`. Adds nothing, so no plan limit refuses it.
 */
export class ReconnectAccount extends Domain.Command(
  "ReconnectAccount",
  {
    middleware: [Session, Audited],
    input: {
      accountId: SocialAccountId,
      platformAccountId: Schema.NonEmptyString,
      login: Schema.NullOr(Login),
      ...Profile,
      scopes: Schema.Array(Schema.String),
      lifetime: TokenLifetime,
      generation: Generation,
    },
    events: [AccountReconnected, ProfileReceived, TokenIssued],
    rejects: [MissingPermission, AccountNotFound, ReconnectMismatch],
    reply: Standing,
  },
  {
    description:
      "Connects an account the workspace has again, with the token set a new sign-in gave: it takes the new token and profile, keeps its id, history and name, and stays off if it was turned off. A sign-in that reached another platform account is refused. Needs social-accounts:connect.",
  },
) {}
