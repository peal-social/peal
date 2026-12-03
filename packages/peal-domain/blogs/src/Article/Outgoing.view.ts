import * as Domain from "@alchemy.run/domain";
import { Article } from "./Article.aggregate.ts";
import { ArticleState, evolveAll } from "./State.ts";

/**
 * What the site's adapters read to send an article, or an update of its
 * post: its content, its site and its pending change, by the article's id,
 * so no text travels in a saga's payload or a call. Also what the
 * `Clearance` middleware reads to know which files to hold. Internal: no
 * middleware, served only in process.
 */
export class Outgoing extends Domain.View(
  "Outgoing",
  {
    from: [Article],
    key: Article,
    state: ArticleState,
    initial: { _tag: "Absent" },
    evolve: evolveAll,
  },
  {
    description:
      "An article's content, site and pending change, for the sites' adapters, in process only.",
  },
) {}
