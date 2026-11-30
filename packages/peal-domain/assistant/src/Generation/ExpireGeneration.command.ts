import * as Domain from "@alchemy.run/domain";
import { GenerationEnded } from "./GenerationEnded.event.ts";
import { GenerationId } from "./Generation.id.ts";

/**
 * The deadline of a generation still on its way, past its provider's own
 * limit: it ends interrupted, and frees its workspace's place. Scheduled
 * when it is asked for; never refused.
 */
export class ExpireGeneration extends Domain.Command(
  "ExpireGeneration",
  {
    input: { generationId: GenerationId },
    events: [GenerationEnded],
  },
  { description: "Ends a generation still on its way past its time, as interrupted." },
) {}
