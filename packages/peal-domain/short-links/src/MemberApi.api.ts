import * as Domain from "@alchemy.run/domain";
import { ShortLinks } from "./ShortLinks.model.ts";

/** What a workspace's members reach: its default, and its links' clicks. */
export class MemberApi extends Domain.Api(
  "short-links",
  {
    model: ShortLinks,
    commands: ["ChooseDefault"],
    views: ["Default", "Clicks"],
    streams: [],
    queries: ["List"],
  },
  {
    description:
      "The short links a workspace's posts went out with: the workspace's default for new posts, each link's clicks by day, and the list of its links with their clicks.",
  },
) {}
