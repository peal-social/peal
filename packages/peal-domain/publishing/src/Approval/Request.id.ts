import * as Schema from "effect/Schema";
import type { PostId } from "peal-domain-shared/Post.id";

/**
 * One request for a post to go out, `<postId>/approval/<n>`: a new one each
 * time the post waits again, so a reviewer who read an earlier one decides
 * nothing by mistake.
 */
export const RequestId = Schema.String.pipe(Schema.brand("RequestId"));
export type RequestId = typeof RequestId.Type;

export const requestIdOf = (postId: PostId, n: number): RequestId =>
  RequestId.make(`${postId}/approval/${n}`);
