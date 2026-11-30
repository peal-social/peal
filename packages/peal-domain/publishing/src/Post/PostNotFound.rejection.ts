import * as Domain from "@alchemy.run/domain";
import { PostId } from "peal-domain-shared/Post.id";

/** No post was written under this id, it was deleted, or it is another workspace's. */
export class PostNotFound extends Domain.Rejection(
  "PostNotFound",
  { postId: PostId },
  { httpApiStatus: 404, description: "No post of the caller's workspace has this id." },
) {}
