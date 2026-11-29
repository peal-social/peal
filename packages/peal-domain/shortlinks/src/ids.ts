import * as Schema from "effect/Schema";

/** The ids other contexts own. Branded strings: the model never looks inside them. */
export const WorkspaceId = Schema.String.pipe(Schema.brand("WorkspaceId"));
export type WorkspaceId = typeof WorkspaceId.Type;

export const ChannelId = Schema.String.pipe(Schema.brand("ChannelId"));
export type ChannelId = typeof ChannelId.Type;

export const PostId = Schema.String.pipe(Schema.brand("PostId"));
export type PostId = typeof PostId.Type;

export const PostTargetId = Schema.String.pipe(Schema.brand("PostTargetId"));
export type PostTargetId = typeof PostTargetId.Type;

/** The part of a post a link is in: 0 for the post, then its thread's. */
export const Part = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
