import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { ClaimKey } from "./Claim.id.ts";

/**
 * Why an account left its workspace: a member disconnected it (`member`),
 * the platform asked Peal to delete its user's data (`dataDeletion`: other
 * models erase what they read of it at once, rather than keep it a while
 * for the same account to come back), the workspace is being erased
 * (`workspaceErased`), or it moved to another workspace of its billing
 * account (`moved`: the other workspace sees a new connection).
 */
export const DisconnectCause = Schema.Literals([
  "member",
  "dataDeletion",
  "workspaceErased",
  "moved",
]);
export type DisconnectCause = typeof DisconnectCause.Type;

/** Where a moved account went: its new id, in the other workspace. */
export const MovedTo = Schema.Struct({ accountId: SocialAccountId, workspaceId: WorkspaceId });
export type MovedTo = typeof MovedTo.Type;

/**
 * The account left its workspace: posts to it fail as a disconnected
 * account's, and other models let go of what they read through it, as
 * `cause` says. Its claim, its place in the plan and its token set go
 * (`Departure`), or follow it to `movedTo`; then the account itself goes
 * (`ForgetAccount`).
 */
export class AccountDisconnected extends Domain.Event("AccountDisconnected", {
  workspaceId: WorkspaceId,
  platform: Platform,
  claim: ClaimKey,
  cause: DisconnectCause,
  movedTo: Schema.NullOr(MovedTo),
}) {}

/** Disconnect an account from the workspace, for good. */
export class DisconnectAccount extends Domain.Command(
  "DisconnectAccount",
  {
    middleware: [Session, Audited],
    input: { accountId: SocialAccountId },
    events: [AccountDisconnected],
    rejects: [MissingPermission, AccountNotFound],
  },
  {
    description:
      "Disconnects an account from the workspace: its token is deleted, it leaves the plan, and what other parts of Peal read through it goes with it. Connecting the same platform account later makes a new account. Needs social-accounts:connect.",
  },
) {}
