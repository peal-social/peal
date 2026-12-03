import * as Domain from "@alchemy.run/domain";
import { PostLinks } from "./PostLinks.aggregate.ts";

/** Removes a deleted workspace's post's count of working review links. */
export class DropPostLinks extends Domain.Rewrite("DropPostLinks", {
  of: PostLinks,
  delete: true,
}) {}
