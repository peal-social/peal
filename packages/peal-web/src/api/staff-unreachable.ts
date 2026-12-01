import { Data } from "effect";

/** A staff call whose answer never came or could not be read. */
export class StaffUnreachable extends Data.TaggedError("StaffUnreachable")<{
  readonly cause: unknown;
}> {}
