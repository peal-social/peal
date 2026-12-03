import * as Schema from "effect/Schema";

/** A build or packaging script stopped: what went wrong, for the person who ran it. */
export class ScriptFailed extends Schema.TaggedError<ScriptFailed>()("ScriptFailed", {
  message: Schema.String,
}) {}
