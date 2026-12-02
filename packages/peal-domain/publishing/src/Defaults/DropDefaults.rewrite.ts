import * as Domain from "@alchemy.run/domain";
import { Defaults } from "./Defaults.aggregate.ts";

/** Removes a deleted workspace's default options on one of its social accounts. */
export class DropDefaults extends Domain.Rewrite("DropDefaults", { of: Defaults, delete: true }) {}
