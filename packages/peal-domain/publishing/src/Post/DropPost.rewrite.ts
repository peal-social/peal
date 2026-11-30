import * as Domain from "@alchemy.run/domain";
import { Post } from "./Post.aggregate.ts";

/** Removes a deleted workspace's post: every event, with what it said and where it went live. */
export class DropPost extends Domain.Rewrite("DropPost", { of: Post, delete: true }) {}
