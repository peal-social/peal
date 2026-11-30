import * as Domain from "@alchemy.run/domain";
import { Thread } from "./Thread.aggregate.ts";

/** Removes a thread's history: when it was read, and the ids of its comments. */
export class DropThread extends Domain.Rewrite(
  "DropThread",
  { of: Thread, delete: true },
  { description: "Removes a thread's history: its reads and its comments' ids." },
) {}
