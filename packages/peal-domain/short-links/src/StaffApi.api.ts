import * as Domain from "@alchemy.run/domain";
import { ShortLinks } from "./ShortLinks.model.ts";

/** What the server's staff reach: a reported link, and turning it off and on again, with a reason. */
export class StaffApi extends Domain.Api(
  "short-links-staff",
  {
    model: ShortLinks,
    commands: ["DisableLink", "EnableLink"],
    views: ["Oversight"],
    streams: [],
    queries: [],
  },
  { description: "Short links as the server's staff handle a report about one." },
) {}
