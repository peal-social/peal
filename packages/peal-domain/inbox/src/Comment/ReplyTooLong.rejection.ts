import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The reply is longer than the inbox or the platform takes, in characters. */
export class ReplyTooLong extends Domain.Rejection(
  "ReplyTooLong",
  { length: Schema.Int, maximum: Schema.Int },
  { httpApiStatus: 400, description: "The reply is longer than the platform takes." },
) {}
