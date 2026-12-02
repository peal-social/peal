import * as Domain from "@alchemy.run/domain";
import { PostTags } from "./PostTags.aggregate.ts";

/** Removes a deleted workspace's post's tags. */
export class DropPostTags extends Domain.Rewrite("DropPostTags", { of: PostTags, delete: true }) {}
