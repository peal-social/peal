import * as Domain from "@alchemy.run/domain";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";

/** Removes a deleted workspace's recycling rule: every event, with its text variants and who started it. */
export class DropRecyclingRule extends Domain.Rewrite("DropRecyclingRule", {
  of: RecyclingRule,
  delete: true,
}) {}
