import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ClaimKey } from "./Claim.id.ts";
import { ClaimTaken } from "./ConnectAccount.command.ts";
import { ClaimReleased, ReleaseClaim } from "./ReleaseClaim.command.ts";

export const ClaimState = Schema.Union([
  Schema.TaggedStruct("Free", {}),
  Schema.TaggedStruct("Held", { accountId: SocialAccountId }),
]);
export type ClaimState = typeof ClaimState.Type;

/**
 * The account a claim holds, as a decision's reply reads it (one instance,
 * or the list a key names); none answers an empty id, which a decision
 * that committed never does.
 */
export const holderOf = (claim: ClaimState | ReadonlyArray<ClaimState>): SocialAccountId => {
  const [state] = Array.isArray(claim)
    ? (claim as ReadonlyArray<ClaimState>)
    : [claim as ClaimState];
  return state?._tag === "Held" ? state.accountId : SocialAccountId.make("");
};

/**
 * One platform account in one workspace, and which account holds it: a
 * workspace connects each platform account once, so every connection that
 * reaches it reads this one instance (`Connection`). It names no person:
 * its key is a digest, its events hold account ids only.
 */
export class Claim extends Domain.Aggregate(
  "Claim",
  {
    id: ClaimKey,
    state: ClaimState,
    initial: { _tag: "Free" },
    events: [ClaimTaken],
    commands: [ReleaseClaim],
    keyOf: (command) => command.claim,
    decide: {
      ReleaseClaim: (s, cmd) =>
        s._tag === "Held" && s.accountId === cmd.accountId
          ? [ClaimReleased.make({ accountId: cmd.accountId })]
          : [],
    },
    evolve: {
      ClaimTaken: (_, e) => ({ _tag: "Held" as const, accountId: e.accountId }),
      ClaimReleased: (s, e) =>
        s._tag === "Held" && s.accountId === e.accountId ? { _tag: "Free" as const } : s,
    },
  },
  { description: "One platform account in one workspace, and the account that holds it." },
) {}
