import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { ClaimKey } from "./Claim.id.ts";

/**
 * Why an account left its workspace, as the accounts model tells it:
 * disconnected by a member (`disconnected`: its metrics stay a week, for
 * the same platform account to take back), at the platform's request to
 * delete its user's data (`dataDeletion`: erased at once), with its
 * workspace (`workspaceErased`), or moved to another workspace of its plan
 * (`moved`: a new account there, which starts afresh).
 */
export const LeaveCause = Schema.Literals(["disconnected", "dataDeletion", "workspaceErased", "moved"]);
export type LeaveCause = typeof LeaveCause.Type;

/** The account left its workspace: neither refreshed nor reported, and forgotten when `Departure` says. */
export class AccountUntracked extends Domain.Event("AccountUntracked", { cause: LeaveCause, claim: ClaimKey }) {}

/**
 * Stop tracking an account that left its workspace. The server sends it on
 * the accounts model's `AccountDisconnected` (its `member` cause is
 * `disconnected` here), with the command id `untrack:<accountId>`. Its
 * posts stop at their next turn, when the gate answers that the account
 * is gone.
 */
export class UntrackAccount extends Domain.Command(
  "UntrackAccount",
  {
    input: { accountId: ChannelId, cause: LeaveCause },
    events: [AccountUntracked],
  },
  { description: "Stops tracking an account that left its workspace." },
) {}
