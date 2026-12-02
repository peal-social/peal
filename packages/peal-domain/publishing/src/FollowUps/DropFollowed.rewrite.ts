import * as Domain from "@alchemy.run/domain";
import { Followed } from "./Followed.aggregate.ts";

/** Removes a deleted workspace's post or social account as a follow-up rule followed it. */
export class DropFollowed extends Domain.Rewrite("DropFollowed", { of: Followed, delete: true }) {}
