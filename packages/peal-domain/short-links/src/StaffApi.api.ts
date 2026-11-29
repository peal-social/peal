import * as Domain from "@alchemy.run/domain";
import { ShortLinks } from "./ShortLinks.model.ts";

/** What the server's staff reach: turning a reported link off and on again. */
export class StaffApi extends Domain.Api(
  "short-links-staff",
  {
    model: ShortLinks,
    commands: ["DisableLink", "EnableLink"],
    views: [],
    streams: [],
    queries: [],
  },
  { description: "Short links as the server's staff handle a report about one." },
) {}
