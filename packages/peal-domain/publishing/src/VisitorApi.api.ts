import * as Domain from "@alchemy.run/domain";
import { Publishing } from "./Publishing.model.ts";

/**
 * What someone without a social account reaches through a review link: the
 * link itself, its post as it would go out (`Visit`), and comments and
 * decisions on its post. No session: the link's token, sent as its digest,
 * is the credential, and `VisitorCheck` stands in front of every read and
 * write.
 */
export class VisitorApi extends Domain.Api(
  "publishing-visitor",
  {
    model: Publishing,
    commands: ["AddVisitorComment", "DecideThroughLink"],
    views: ["LinkPage"],
    streams: [],
    queries: ["Visit"],
  },
  {
    description:
      "A review link, as whoever holds it uses it: open it, comment on its post, and approve it or ask for changes where the link allows.",
  },
) {}
