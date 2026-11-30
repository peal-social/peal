import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform } from "../Platform.ts";
import { TokenLifetime } from "../Token/TokenLifetime.ts";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { AccountConnected } from "./AdmitAccount.command.ts";
import { ClaimKey } from "./Claim.id.ts";
import { AccountIdTaken, AlreadyConnected, ClaimTaken } from "./ConnectAccount.command.ts";
import { AccountDisconnected } from "./DisconnectAccount.command.ts";
import { Label } from "./Profile.ts";

/** The account is in that workspace already. */
export class AlreadyThere extends Domain.Rejection(
  "AlreadyThere",
  { accountId: ChannelId },
  { httpApiStatus: 409, description: "The account is in that workspace already." },
) {}

/**
 * An account arrived from another workspace of its billing account, under
 * a new id: the same platform account, profile, token set, standing and
 * time of sign-in, without the name the other workspace gave it. Internal:
 * other models hear `AccountConnected`.
 */
export class AccountMovedIn extends Domain.Event("AccountMovedIn", {
  from: ChannelId,
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  claim: ClaimKey,
  platformAccountId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  label: Schema.NullOr(Label),
  generation: Schema.Int,
  lifetime: TokenLifetime,
  scopes: Schema.Array(Schema.String),
  signedInAt: Schema.DateTimeUtc,
  disabled: Schema.Boolean,
  reconnectNeeded: Schema.Boolean,
}) {}

/**
 * Move an account to another workspace of its billing account, as a new
 * account there (`newAccountId`, under that workspace's `newClaim`): the
 * workspace it leaves sees it disconnected, the other sees it connected,
 * and the platform is asked nothing. The workspaces model sends it once it
 * decided the caller may (a partner moving its customer's account) and the
 * two workspaces share a plan; no plan limit is asked, since the plan
 * holds as many accounts as before. `Move` decides it.
 */
export class MoveAccount extends Domain.Command(
  "MoveAccount",
  {
    input: {
      accountId: ChannelId,
      to: WorkspaceId,
      newAccountId: ChannelId,
      newClaim: ClaimKey,
    },
    events: [AccountDisconnected, AccountMovedIn, AccountConnected, ClaimTaken],
    rejects: [AccountNotFound, AlreadyThere, AlreadyConnected, AccountIdTaken],
    // The account's id in the other workspace.
    reply: { accountId: ChannelId },
  },
  {
    description:
      "Moves an account to another workspace of its billing account, as a new account there with the same token and standing.",
  },
) {}
