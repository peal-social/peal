import * as Domain from "@alchemy.run/domain";
import { Publishing } from "./Publishing.model.ts";

/**
 * What the server's staff read of publishing when they check the server's
 * health: the posts due across every workspace. Nothing to change.
 */
export class StaffApi extends Domain.Api(
  "publishing-staff",
  { model: Publishing, commands: [], views: [], streams: [], queries: ["Due"] },
  {
    description:
      "Publishing across every workspace, as the server's staff read it: the posts due soon and those overdue.",
  },
) {}
