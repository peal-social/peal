import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ArticleId } from "../Article/Article.id.ts";
import { SitePostClaimed } from "./EndCall.command.ts";
import { SitePostId } from "./SitePost.id.ts";

/**
 * One post on one website, and the article it is. A unique value: every
 * call that ends with the site holding a post claims it in the same commit
 * (`Recording`), so two articles whose searches found the same post never
 * both take it. This replaces the old server's rule that a search adopted a
 * post only when no other article of the social account held it, which the
 * social account's lock made safe. A claim is never given back: an article
 * deleted from Peal leaves its post on the site, and no other article takes
 * it. It holds ids only.
 */
export class SitePost extends Domain.Aggregate(
  "SitePost",
  {
    id: SitePostId,
    state: Schema.Union([
      Schema.TaggedStruct("Free", {}),
      Schema.TaggedStruct("Claimed", { articleId: ArticleId }),
    ]),
    initial: { _tag: "Free" },
    events: [SitePostClaimed],
    evolve: {
      SitePostClaimed: (s, e) =>
        s._tag === "Free" ? { _tag: "Claimed" as const, articleId: e.articleId } : s,
    },
  },
  { description: "A post on a website, and the one article that is it." },
) {}
