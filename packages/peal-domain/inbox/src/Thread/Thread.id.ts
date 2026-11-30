import * as Schema from "effect/Schema";

/**
 * A thread: the comments under one post as it went out on one social account (a
 * published target), so its id is that target's id, as publishing made it.
 */
export const ThreadId = Schema.String.pipe(Schema.brand("ThreadId"));
export type ThreadId = typeof ThreadId.Type;
