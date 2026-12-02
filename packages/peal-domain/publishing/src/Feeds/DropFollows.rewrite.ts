import * as Domain from "@alchemy.run/domain";
import { Follows } from "./Follows.aggregate.ts";

/** Removes a deleted workspace's count of its feeds and of the reads its members asked. */
export class DropFollows extends Domain.Rewrite("DropFollows", { of: Follows, delete: true }) {}
