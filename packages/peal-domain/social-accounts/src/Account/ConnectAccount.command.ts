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
import { ClaimKey } from "./Claim.id.ts";
import { Profile } from "./Profile.ts";
import { ProfileReceived } from "./ProfileReceived.event.ts";

/**
 * The workspace has this platform account already, under `accountId`:
 * connect it again there (`ReconnectAccount`) rather than add it twice.
 */
export class AlreadyConnected extends Domain.Rejection(
  "AlreadyConnected",
  { accountId: SocialAccountId },
  {
    httpApiStatus: 409,
    description:
      "The workspace has this platform account already, under the id given: reconnect it there.",
  },
) {}

/** Another account was made under this id. Draw another. */
export class AccountIdTaken extends Domain.Rejection(
  "AccountIdTaken",
  { accountId: SocialAccountId },
  { httpApiStatus: 409, description: "Another account was made under this id. Draw another." },
) {}

/**
 * A sign-in reached an account the workspace does not have: it waits for
 * room in the plan (`Admission`) before it counts as connected. Internal:
 * the platform's id of the account goes with the account and nowhere else.
 */
export class AccountRequested extends Domain.Event("AccountRequested", {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  claim: ClaimKey,
  platformAccountId: Schema.NonEmptyString,
}) {}

/** The platform account is now this account's, in its workspace. */
export class ClaimTaken extends Domain.Event("ClaimTaken", { accountId: SocialAccountId }) {}

/**
 * Add an account a sign-in, a website's key or a chat's secret reached, to
 * the member's workspace. The server sends it once the platform answered
 * and the token set is in the `Tokens` store as `generation`. `Connection`
 * decides it with the account's claim, so a workspace holds each platform
 * account once; the account then waits for room in the plan.
 */
export class ConnectAccount extends Domain.Command(
  "ConnectAccount",
  {
    middleware: [Session, Audited],
    input: {
      accountId: SocialAccountId,
      claim: ClaimKey,
      workspaceId: WorkspaceId,
      platform: Platform,
      login: Schema.NullOr(Login),
      platformAccountId: Schema.NonEmptyString,
      ...Profile,
      scopes: Schema.Array(Schema.String),
      lifetime: TokenLifetime,
      generation: Generation,
    },
    events: [AccountRequested, ProfileReceived, TokenIssued, ClaimTaken],
    rejects: [MissingPermission, AlreadyConnected, AccountIdTaken],
    // The account that holds the platform account now.
    reply: { accountId: SocialAccountId },
  },
  {
    description:
      "Adds an account a sign-in reached to the workspace, under the id the server drew, once its token set is stored. It counts as connected once the plan has room for it; watch its details. A platform account the workspace has already is refused with the id it has. Needs social-accounts:connect.",
  },
) {}
