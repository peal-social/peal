import * as Data from "effect/Data";

/** The configuration's script could not run on the server: SSH refused, or nothing answered. */
export class HostUnreachable extends Data.TaggedError("Peal.Host.HostUnreachable")<{
  readonly reason: string;
}> {}
