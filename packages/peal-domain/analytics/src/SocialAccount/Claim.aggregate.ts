import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { leftKeptForMillis } from "../Retention.ts";
import { ClaimKey } from "./Claim.id.ts";
import { ClaimLeft, LeaveClaim } from "./LeaveClaim.command.ts";
import { ClaimTaken } from "./TrackSocialAccount.command.ts";

export const ClaimState = Schema.Union([
  Schema.TaggedStruct("Free", {}),
  Schema.TaggedStruct("Held", { socialAccountId: SocialAccountId }),
  Schema.TaggedStruct("Left", {
    socialAccountId: SocialAccountId,
    at: Schema.DateTimeUtc,
    returnable: Schema.Boolean,
  }),
]);
export type ClaimState = typeof ClaimState.Type;

/**
 * One platform social account in one workspace, as analytics knows it: which
 * tracked social account holds it, or which one left it and when. It replaces the
 * old `account_ref` digest kept on a gone social account. It names no person, so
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
        s._tag === "Held" && s.socialAccountId === cmd.socialAccountId
          ? [ClaimLeft.make({ socialAccountId: cmd.socialAccountId, returnable: cmd.returnable })]
          : [],
    },
    evolve: {
      ClaimTaken: (_, e) => ({ _tag: "Held" as const, socialAccountId: e.socialAccountId }),
      ClaimLeft: (_, e, { at }) => ({
        _tag: "Left" as const,
        socialAccountId: e.socialAccountId,
        at,
        returnable: e.returnable,
      }),
    },
  },
  {
    description:
      "One platform social account in one workspace: which tracked social account holds it, or left it.",
  },
) {}

/** The social account a new one comes back as, at `now`: the one that left it less than a week ago, returnable. */
export const returningFrom = (s: ClaimState, now: DateTime.Utc): SocialAccountId | null =>
  s._tag === "Left" &&
  s.returnable &&
  DateTime.toEpochMillis(now) < DateTime.toEpochMillis(s.at) + leftKeptForMillis
    ? s.socialAccountId
    : null;
