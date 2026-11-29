import * as Domain from "@alchemy.run/domain";
import { ShortLinks } from "./ShortLinks.model.ts";

/**
 * What the server itself reaches, in process only: publishing issues links,
 * and the redirect route reads a code and counts its visits. None of it has
 * middleware, so it must never be served over the network.
 */
export class ShortLinksInternalApi extends Domain.Api(
  "shortlinks-internal",
  {
    model: ShortLinks,
    commands: ["IssueShortLink", "CountVisit"],
    views: ["Redirect"],
    streams: [],
    queries: [],
  },
  { description: "Short links as publishing and the redirect route reach them, in process." },
) {}
