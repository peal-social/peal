import * as Domain from "@alchemy.run/domain";
import { forgotten } from "./Brief.ts";
import { Generation } from "./Generation.aggregate.ts";
import { GenerationRequested } from "./RequestGeneration.command.ts";

/**
 * Erases what a member wrote for a generation (its prompt, its captions,
 * its edit) once it ended: the old server nulled the prompt and the plan
 * when a job ended. The rest of the request stays.
 */
export class ForgetBrief extends Domain.Rewrite(
  "ForgetBrief",
  {
    of: Generation,
    events: {
      GenerationRequested: (event) =>
        GenerationRequested.make({
          workspaceId: event.workspaceId,
          requestedBy: event.requestedBy,
          brief: forgotten(event.brief),
        }),
    },
  },
  { description: "Erases a generation's prompt, captions and edit once it ended." },
) {}
