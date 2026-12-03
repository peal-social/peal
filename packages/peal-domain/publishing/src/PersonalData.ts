import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type DataSubject, isTheirs } from "peal-domain-shared/DataSubject";
import { PostId } from "peal-domain-shared/Post.id";
import { PostState } from "./Post/PostState.ts";

/** A post as a copy of someone's data holds it: as its members read it (`Details`). */
export const PostCopy = Schema.Struct({ postId: PostId, post: PostState });
export type PostCopy = typeof PostCopy.Type;

/**
 * What publishing keeps of a person, for a copy of their data: the posts
 * they wrote, in any workspace, and every post of a workspace they alone
 * belong to. What the team wrote in a workspace they share stays the team's.
 */
export const Section = Schema.Struct({ posts: Schema.Array(PostCopy) });
export type Section = typeof Section.Type;

/** Whether a post is part of the person's copy: theirs, or of a workspace that is theirs. */
export const isTheirPost = (subject: DataSubject, copy: PostCopy): boolean =>
  copy.post._tag === "Created" && isTheirs(subject, copy.post.workspaceId, copy.post.authorId);

/** The posts of the person's copy, among those read. */
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<PostCopy>): Section => ({
  posts: read.filter((copy) => isTheirPost(subject, copy)),
});

/**
 * Publishing's part of a person's copy of their data. The server
 * implements it, reading each of the person's workspaces' posts as them.
 */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Publishing/PersonalData") {}

/** Over posts held in memory, for stories and tests. */
export const memoryPersonalData = (posts: ReadonlyArray<PostCopy>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, posts)) }),
  );
