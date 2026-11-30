import * as Domain from "@alchemy.run/domain";
import { Thread } from "./Thread.aggregate.ts";

/** Removes a deleted workspace's review thread: its comments and the names visitors gave. */
export class DropThread extends Domain.Rewrite("DropThread", { of: Thread, delete: true }) {}
