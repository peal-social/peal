import * as Domain from "@alchemy.run/domain";
import { RecyclingRules } from "./RecyclingRules.aggregate.ts";

/** Removes a deleted workspace's count of its recycling rules. */
export class DropRecyclingRules extends Domain.Rewrite("DropRecyclingRules", {
  of: RecyclingRules,
  delete: true,
}) {}
