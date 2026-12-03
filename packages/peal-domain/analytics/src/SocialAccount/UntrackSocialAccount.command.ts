import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ClaimKey } from "./Claim.id.ts";

/**
 * Why a social account left its workspace, as the social accounts model tells it:
 * disconnected by a member (`disconnected`: its metrics stay a week, for
 * the same platform social account to take back), at the platform's request to
 * delete its user's data (`dataDeletion`: erased at once), with its
 * workspace (`workspaceErased`), or moved to another workspace of its plan
 * (`moved`: a new social account there, which starts afresh).
 */
export const LeaveCause = Schema.Literals([
  "disconnected",
  "dataDeletion",
  "workspaceErased",
  "moved",
]);
export type LeaveCause = typeof LeaveCause.Type;

/** The social account left its workspace: neither refreshed nor reported, and forgotten when `Departure` says. */
export class SocialAccountUntracked extends Domain.Event("SocialAccountUntracked", {
  cause: LeaveCause,
  claim: ClaimKey,
}) {}

/**
 * Stop tracking a social account that left its workspace. The server sends it on
 * the social accounts model's `AccountDisconnected` (its `member` cause is
 * `disconnected` here), with the command id `untrack:<socialAccountId>`. Its
 * posts stop at their next turn, when the gate answers that the social account
 * is gone.
 */
export class UntrackSocialAccount extends Domain.Command(
  "UntrackSocialAccount",
  {
    input: { socialAccountId: SocialAccountId, cause: LeaveCause },
    events: [SocialAccountUntracked],
  },
  { description: "Stops tracking a social account that left its workspace." },
) {}
