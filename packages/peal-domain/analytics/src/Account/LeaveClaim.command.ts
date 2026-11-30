import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { ClaimKey } from "./Claim.id.ts";

/**
 * The account that held the claim left: the same platform account,
 * connected to the workspace again within the week, takes its metrics back,
 * unless `returnable` is false (a data deletion, an erasure, a move).
 */
export class ClaimLeft extends Domain.Event("ClaimLeft", { accountId: ChannelId, returnable: Schema.Boolean }) {}

/** Let go of a claim its account no longer holds. `Departure` sends it. A claim another account holds records nothing. */
export class LeaveClaim extends Domain.Command(
  "LeaveClaim",
  {
    input: { claim: ClaimKey, accountId: ChannelId, returnable: Schema.Boolean },
    events: [ClaimLeft],
  },
  { description: "Lets go of the claim of an account that left." },
) {}
