import * as Domain from "@alchemy.run/domain";
import { ThreadEnded } from "./ThreadEnded.event.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * The thread's window passed: it is read no more. Scheduled by `Deadlines`
 * at the window's end; it reports a fact, so it is never refused, and a
 * thread that already ended records nothing.
 */
export class CloseThread extends Domain.Command(
  "CloseThread",
  { input: { threadId: ThreadId }, events: [ThreadEnded] },
  { description: "Ends a thread's reading when its window passes." },
) {}
