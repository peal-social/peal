import * as Data from "effect/Data";

/** A step's change failed on the server, or did not hold: the run stopped there. */
export class HostRefused extends Data.TaggedError("Peal.Host.HostRefused")<{
  readonly step: string;
  readonly stderr: string;
}> {}
