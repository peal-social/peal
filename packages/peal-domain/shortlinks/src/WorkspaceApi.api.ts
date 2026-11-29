import * as Domain from "@alchemy.run/domain";
import { ShortLinks } from "./ShortLinks.model.ts";

/** What a workspace's members reach: its default, and its links' clicks. */
export class WorkspaceApi extends Domain.Api(
  "WorkspaceApi",
  {
    model: ShortLinks,
    commands: ["ChooseShortLinkDefault"],
    views: ["ShortLinkDefault", "ShortLinkClicks"],
    streams: [],
    queries: ["ShortLinkReport"],
  },
  {
    description:
      "The short links a workspace's posts went out with: the workspace's default for new posts, each link's counted visits by day, and a report across its links.",
  },
) {}
