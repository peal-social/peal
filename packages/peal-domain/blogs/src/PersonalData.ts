import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type DataSubject, isTheirs } from "peal-domain-shared/DataSubject";
import { ArticleId } from "./Article/Article.id.ts";
import { ArticleState } from "./Article/State.ts";

/** An article as a copy of someone's data holds it: as its members read it (`Details`). */
export const ArticleCopy = Schema.Struct({ articleId: ArticleId, article: ArticleState });
export type ArticleCopy = typeof ArticleCopy.Type;

/**
 * What the blogs keep of a person, for a copy of their data: the articles
 * they wrote, in any workspace, and every article of a workspace they alone
 * belong to.
 */
export const Section = Schema.Struct({ articles: Schema.Array(ArticleCopy) });
export type Section = typeof Section.Type;

/** The articles of the person's copy, among those read. */
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<ArticleCopy>): Section => ({
  articles: read.filter(
    ({ article }) =>
      article._tag === "Created" && isTheirs(subject, article.workspaceId, article.authorId),
  ),
});

/** The blogs' part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Blogs/PersonalData") {}

/** Over articles held in memory, for stories and tests. */
export const memoryPersonalData = (articles: ReadonlyArray<ArticleCopy>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, articles)) }),
  );
