import { Data } from "effect";

/** A staff call the server refused, by the refusal's tag and status. */
export class StaffRefused extends Data.TaggedError("StaffRefused")<{
  readonly status: number;
  readonly tag: string;
}> {}
