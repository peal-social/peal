import * as Domain from "@alchemy.run/domain";
import { FollowUp } from "./FollowUp.aggregate.ts";

/** Removes a deleted workspace's follow-up: what it was armed on, and what it did. */
export class DropFollowUp extends Domain.Rewrite("DropFollowUp", { of: FollowUp, delete: true }) {}
