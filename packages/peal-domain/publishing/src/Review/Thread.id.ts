import * as Schema from "effect/Schema";

/** A thread of comments on a post: its first comment and the answers to it. Made by the caller. */
export const ThreadId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)).pipe(
  Schema.brand("ThreadId"),
);
export type ThreadId = typeof ThreadId.Type;
