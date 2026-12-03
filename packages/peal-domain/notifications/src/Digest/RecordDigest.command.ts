import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { Week } from "./Week.ts";

/** Why a digest did not go: the person is gone, turned it off meanwhile, or had nothing to be told. */
export const SkipReason = Schema.Literals(["readerGone", "turnedOff", "nothingToTell"]);

/** Why a digest failed: the transport refused it for good, or kept refusing it for now until the last try. */
export const FailReason = Schema.Literals(["refused", "gaveUp"]);

/** How a digest's run ended. */
export const DigestOutcome = Schema.Union([
  Schema.TaggedStruct("Sent", {}),
  Schema.TaggedStruct("Skipped", { reason: SkipReason }),
  Schema.TaggedStruct("Failed", { reason: FailReason }),
]);
export type DigestOutcome = typeof DigestOutcome.Type;

/** The transport took the week's digest. */
export class DigestSent extends Domain.Event("DigestSent", { week: Week }) {}

/** The week's digest did not go, and why. */
export class DigestSkipped extends Domain.Event("DigestSkipped", {
  week: Week,
  reason: SkipReason,
}) {}

/** The week's digest could not be sent. */
export class DigestFailed extends Domain.Event("DigestFailed", {
  week: Week,
  reason: FailReason,
}) {}

/** Report how a week's digest ended. Sent by `SendDigest`; never refused, recorded once a week. */
export class RecordDigest extends Domain.Command(
  "RecordDigest",
  {
    input: { userId: UserId, week: Week, outcome: DigestOutcome },
    events: [DigestSent, DigestSkipped, DigestFailed],
  },
  { description: "Records how a person's weekly digest ended." },
) {}
