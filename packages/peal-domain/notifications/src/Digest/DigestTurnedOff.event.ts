import * as Domain from "@alchemy.run/domain";

/** The person no longer gets the weekly digest: its next one is called off. */
export class DigestTurnedOff extends Domain.Event("DigestTurnedOff", {}) {}
