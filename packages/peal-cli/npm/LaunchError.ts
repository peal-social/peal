import * as Schema from "effect/Schema";

/**
 * Why the `peal` npm package could not run the executable: no executable
 * for this system, its platform package missing, or the executable failing
 * to start. The message is the one the person reads.
 */
export class LaunchError extends Schema.TaggedError<LaunchError>()(
  "LaunchError",
  { message: Schema.String }
) {}
