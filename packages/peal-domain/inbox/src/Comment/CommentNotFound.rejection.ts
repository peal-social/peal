import * as Domain from "@alchemy.run/domain";
import { CommentId } from "./Comment.id.ts";

/** No comment of the caller's workspace has this id. */
export class CommentNotFound extends Domain.Rejection(
  "CommentNotFound",
  { commentId: CommentId },
  { httpApiStatus: 404, description: "No comment of this workspace has this id." },
) {}
