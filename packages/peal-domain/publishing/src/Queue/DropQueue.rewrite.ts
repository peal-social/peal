import * as Domain from "@alchemy.run/domain";
import { Queue } from "./Queue.aggregate.ts";

/** Removes a deleted workspace's queue: every event, with its name, its week and the times its posts held. */
export class DropQueue extends Domain.Rewrite("DropQueue", { of: Queue, delete: true }) {}
