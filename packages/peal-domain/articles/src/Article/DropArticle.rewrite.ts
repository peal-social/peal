import * as Domain from "@alchemy.run/domain";
import { Article } from "./Article.aggregate.ts";

/**
 * Removes a deleted article's whole history, its text and its author with
 * it: the workspace's erasure runs it on each article after `EraseArticle`.
 * The site's copy stays on the site, as the privacy policy says.
 */
export class DropArticle extends Domain.Rewrite(
  "DropArticle",
  { of: Article, delete: true },
  { description: "Removes an erased article's history." },
) {}
