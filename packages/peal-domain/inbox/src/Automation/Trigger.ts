import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/**
 * Where an automation answers: the comments under one Peal post (`Post`),
 * under one external platform post (`PlatformPost`), or under every post of
 * one social account (`SocialAccount`). Active per-post rules (`Post` and
 * `PlatformPost`) take precedence over account-wide rules on that post.
 */
export const Scope = Schema.Union([
  Schema.TaggedStruct("Post", { postId: PostId }),
  Schema.TaggedStruct("SocialAccount", { socialAccountId: SocialAccountId }),
  Schema.TaggedStruct("PlatformPost", {
    socialAccountId: SocialAccountId,
    platformPostId: Schema.String,
  }),
]);
export type Scope = typeof Scope.Type;

/** Whether a scope targets a single post (either a Peal post or an external platform post). */
export const isPerPostScope = (scope: Scope): boolean =>
  scope._tag === "Post" || scope._tag === "PlatformPost";

/** Whether a scope covers a comment under `postId` / `platformPostId` on `socialAccountId`. */
export const covers = (
  scope: Scope,
  postId: string | null,
  socialAccountId: string,
  platformPostId: string | null = null,
): boolean => {
  switch (scope._tag) {
    case "Post":
      return postId !== null && scope.postId === postId;
    case "PlatformPost":
      return (
        scope.socialAccountId === socialAccountId &&
        platformPostId !== null &&
        scope.platformPostId === platformPostId
      );
    case "SocialAccount":
      return scope.socialAccountId === socialAccountId;
  }
};

/** The most replies one automation writes a UTC day, whatever its comments. */
export const maxRepliesPerDay = 25;
