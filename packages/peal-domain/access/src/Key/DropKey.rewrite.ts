import * as Domain from "@alchemy.run/domain";
import { Key } from "./Key.aggregate.ts";

/** Removes a deleted workspace's key: its name, its start, who made it. */
export class DropKey extends Domain.Rewrite("DropKey", { of: Key, delete: true }) {}
