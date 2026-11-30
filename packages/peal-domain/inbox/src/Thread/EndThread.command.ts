import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ThreadEnded } from "./ThreadEnded.event.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * Stop reading a thread: Peal deleted its post from the platform
 * (`removed`, sent by the server's policy over publishing's removal, its
 * comments kept their 30 days), or its social account left (`disconnected`, sent
 * by `Departure`). Never refused; a thread already ended stays as it ended.
 */
export class EndThread extends Domain.Command(
  "EndThread",
  {
    input: { threadId: ThreadId, reason: Schema.Literals(["removed", "disconnected"]) },
    events: [ThreadEnded],
  },
  { description: "Stops reading a thread whose post was removed or whose social account left." },
) {}
