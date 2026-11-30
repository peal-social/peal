import * as Data from "effect/Data";

/** An operator's claim on the media folder did not hold: the store had another marker once it was written. */
export class ClaimLost extends Data.TaggedError("ClaimLost")<{}> {}
