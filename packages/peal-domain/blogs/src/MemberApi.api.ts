import * as Domain from "@alchemy.run/domain";
import { Blogs } from "./Blogs.model.ts";

/** What a workspace's members reach: their articles, from draft to what is on the site. */
export class MemberApi extends Domain.Api(
  "blogs",
  {
    model: Blogs,
    commands: [
      "CreateArticle",
      "EditArticle",
      "ScheduleArticle",
      "RetryArticle",
      "UnscheduleArticle",
      "DeleteArticle",
      "UpdateArticle",
      "UnpublishArticle",
    ],
    views: ["Details"],
    streams: [],
    queries: ["List"],
  },
  {
    description:
      "A workspace's articles for its websites: list them, of one website or all, write them, give them a time, take them back, send them again, delete them, and update or unpublish what is on the site.",
  },
) {}
