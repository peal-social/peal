import * as Domain from "@alchemy.run/domain";
import { ShortLinks } from "./ShortLinks.model.ts";

/**
 * What the server itself reaches, in process only: publishing creates links,
 * and the redirect route reads a code and records its clicks. None of it has
 * middleware, so it must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "short-links-internal",
  {
    model: ShortLinks,
    commands: ["CreateLink", "RecordClick"],
    views: ["Redirect", "Setting"],
    streams: [],
    queries: [],
  },
  { description: "Short links as publishing and the redirect route reach them, in process." },
) {}
