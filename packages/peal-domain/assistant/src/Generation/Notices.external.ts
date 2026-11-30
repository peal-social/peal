import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Ending, Kind } from "./Brief.ts";
import { GenerationId } from "./Generation.id.ts";

/**
 * The notifications model, as the assistant needs it: tell the member who
 * asked for a generation that it ended, in the app alone, never by email.
 * The server implements it with that model's internal Api; `key` makes a
 * notice sent twice arrive once.
 */
export class Notices extends Domain.ExternalSystem(
  "Notices",
  {
    tell: {
      args: {
        key: Schema.String,
        workspaceId: WorkspaceId,
        userId: UserId,
        generationId: GenerationId,
        kind: Kind,
        ending: Ending,
      },
      success: {},
    },
  },
  { description: "The in-app notice to the member who asked for a generation, once it ended." },
) {}
