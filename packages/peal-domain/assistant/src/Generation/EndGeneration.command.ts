import * as Domain from "@alchemy.run/domain";
import { Ending } from "./Brief.ts";
import { GenerationId } from "./Generation.id.ts";
import { GenerationEnded } from "./GenerationEnded.event.ts";

/** Record how a running generation's call ended. Sent by the `Generate` saga; never refused. */
export class EndGeneration extends Domain.Command(
  "EndGeneration",
  {
    input: { generationId: GenerationId, ending: Ending },
    events: [GenerationEnded],
  },
  { description: "Records the file a generation made, or why it failed." },
) {}
