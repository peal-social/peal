import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { leftKeptForMillis } from "../Retention.ts";
import { ClaimKey } from "./Claim.id.ts";
import { ClaimLeft, LeaveClaim } from "./LeaveClaim.command.ts";
import { ClaimTaken } from "./TrackAccount.command.ts";

export const ClaimState = Schema.Union([
  Schema.TaggedStruct("Free", {}),
  Schema.TaggedStruct("Held", { accountId: ChannelId }),
  Schema.TaggedStruct("Left", { accountId: ChannelId, at: Schema.DateTimeUtc, returnable: Schema.Boolean }),
]);
export type ClaimState = typeof ClaimState.Type;

/**
 * One platform account in one workspace, as analytics knows it: which
 * tracked account holds it, or which one left it and when. It replaces the
 * old `account_ref` digest kept on a gone channel. It names no person, so
 * it is never erased.
 */
export class Claim extends Domain.Aggregate(
  "Claim",
  {
    id: ClaimKey,
    state: ClaimState,
    initial: { _tag: "Free" },
    events: [ClaimTaken],
    commands: [LeaveClaim],
    keyOf: (command) => command.claim,
    decide: {
      LeaveClaim: (s, cmd) =>
        s._tag === "Held" && s.accountId === cmd.accountId
          ? [new ClaimLeft({ accountId: cmd.accountId, returnable: cmd.returnable })]
          : [],
    },
    evolve: {
      ClaimTaken: (_, e) => ({ _tag: "Held" as const, accountId: e.accountId }),
      ClaimLeft: (_, e, { at }) => ({ _tag: "Left" as const, accountId: e.accountId, at, returnable: e.returnable }),
    },
  },
  { description: "One platform account in one workspace: which tracked account holds it, or left it." },
) {}

/** The account a new one comes back as, at `now`: the one that left it less than a week ago, returnable. */
export const returningFrom = (s: ClaimState, now: DateTime.Utc): ChannelId | null =>
  s._tag === "Left" &&
  s.returnable &&
  DateTime.toEpochMillis(now) < DateTime.toEpochMillis(s.at) + leftKeptForMillis
    ? s.accountId
    : null;
