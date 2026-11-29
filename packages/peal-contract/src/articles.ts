import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  OpenApi,
} from "effect/http-api";

import { ArticleChangeRefused } from "./article-change-refused.ts";
import { ArticleNotFound } from "./article-not-found.ts";
import { ArticleRejected } from "./article-rejected.ts";
import { ArticleStateConflict } from "./article-state-conflict.ts";
import { ArticleStateNameSchema } from "./article-state-name.ts";
import { Authentication } from "./authentication.ts";
import { ChannelNotFound } from "./channel-not-found.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { InvalidTimeZone } from "./invalid-time-zone.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { PlatformUnreachable } from "./platform-unreachable.ts";
import { FailureReasonSchema, UnconfirmedReasonSchema } from "./posts.ts";
import { UnknownMedia } from "./unknown-media.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** The longest title an article takes. */
export const maxArticleTitleLength = 500;

/** The longest excerpt. */
export const maxArticleExcerptLength = 1000;

/** The most tags, and the most categories, an article names. */
export const maxArticleTerms = 20;

/** The longest name of a tag or a category. */
export const maxArticleTermLength = 200;

/** The most articles a page holds, and how many when not told. */
export const maxArticlePageSize = 100;

export const defaultArticlePageSize = 50;

export const ArticleSiteStatusSchema = Schema.Literals([
  "publish",
  "draft",
  "future",
]).annotate({
  description:
    "What the site makes of the article when Peal sends it. `publish`: a post published at once. `draft`: a draft to finish on the site. `future`: a post scheduled on the site, which the site publishes itself at the article's time; Peal then sends it as soon as it is scheduled.",
  identifier: "ArticleSiteStatus",
});

export type ArticleSiteStatus = typeof ArticleSiteStatusSchema.Type;

/**
 * An article's body: the document of the web app's rich-text editor, in
 * its JSON (a ProseMirror document). The server writes the site's HTML
 * from the document alone.
 */
export const ArticleBodySchema = Schema.Struct({
  content: Schema.Array(Schema.Unknown).annotateKey({
    description:
      "The document's blocks, each with a `type`: `paragraph` and `heading` (`attrs.level` 2, 3 or 4) of inline `text` (with `marks`: `bold`, `italic`, `strike`, `code`, and `link` with `attrs.href` on http, https or mailto) and `hardBreak`; `bulletList` and `orderedList` (`attrs.start`) of `listItem`s; `blockquote`; `horizontalRule`; `codeBlock` of plain text; `image` with `attrs.mediaId`, a file of the workspace's library, and `attrs.alt`. Anything else is refused (ArticleRejected `bodyInvalid`).",
  }),
  type: Schema.Literal("doc").annotateKey({
    description: "Always `doc`.",
  }),
}).annotate({
  description:
    "The rich-text editor's document: blocks of paragraphs, headings, lists, quotes, rules, code and images.",
  identifier: "ArticleBody",
});

export type ArticleBody = typeof ArticleBodySchema.Type;

const termsSchema = Schema.Array(
  Schema.String.check(Schema.isMaxLength(maxArticleTermLength))
).check(Schema.isMaxLength(maxArticleTerms));

const mediaIdSchema = Schema.String.annotate({ format: "uuid" });

export const ArticleInputSchema = Schema.Struct({
  body: ArticleBodySchema.annotateKey({ description: "The article's body." }),
  categories: Schema.optionalKey(termsSchema).annotateKey({
    description: `The categories' names, as the site shows them: ${String(maxArticleTerms)} at most, of ${String(maxArticleTermLength)} characters each. The site finds each whatever its case, or makes it (a category, when the account may manage them).`,
  }),
  coverMediaId: Schema.optionalKey(Schema.NullOr(mediaIdSchema)).annotateKey({
    description:
      "The id of an image of the workspace's library, the post's featured image on the site. Null or left out, none.",
  }),
  excerpt: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.check(Schema.isMaxLength(maxArticleExcerptLength))
    )
  ).annotateKey({
    description: `A short summary the site shows with the post, as plain text, ${String(maxArticleExcerptLength)} characters at most. Null or left out, none.`,
  }),
  siteStatus: Schema.optionalKey(ArticleSiteStatusSchema).annotateKey({
    description:
      "What the site makes of the article when Peal sends it. `publish` when left out.",
  }),
  tags: Schema.optionalKey(termsSchema).annotateKey({
    description: `The tags' names, as the site shows them: ${String(maxArticleTerms)} at most, of ${String(maxArticleTermLength)} characters each, within what the site takes. The site finds each whatever its case, or makes it.`,
  }),
  title: Schema.String.check(
    Schema.isMaxLength(maxArticleTitleLength)
  ).annotateKey({
    description: `The article's title, as plain text, ${String(maxArticleTitleLength)} characters at most, or fewer when the site takes fewer. It may be blank while a draft.`,
  }),
}).annotate({
  description: "What an article says, and how it lands on the site.",
  identifier: "ArticleInput",
});

export type ArticleInput = typeof ArticleInputSchema.Type;

const timeZoneSchema = Schema.String.annotateKey({
  description:
    "The IANA time zone the article is scheduled in, such as `Europe/Paris` (InvalidTimeZone otherwise).",
});

export const ArticleTimeSchema = Schema.Struct({
  at: Schema.optionalKey(InstantSchema).annotateKey({
    description:
      "When Peal sends the article, in UTC (ISO 8601); it must not have passed. Left out, now.",
  }),
  timeZone: timeZoneSchema,
}).annotate({
  description:
    "When an article goes out: at `at`, or now when it is left out, with the time zone it is scheduled in.",
  identifier: "ArticleTime",
});

export type ArticleTime = typeof ArticleTimeSchema.Type;

export const NewArticleSchema = Schema.Struct({
  ...ArticleInputSchema.fields,
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the website's channel, as `channels.list` answers it: a channel connected with `connectSite`.",
  }),
  schedule: Schema.optionalKey(ArticleTimeSchema).annotateKey({
    description:
      "When to send it: given, the article is scheduled at once; left out, it is a draft.",
  }),
}).annotate({
  description: "A new article, for one of the workspace's websites.",
  identifier: "NewArticle",
});

export type NewArticle = typeof NewArticleSchema.Type;

const scheduledFields = {
  scheduledAt: InstantSchema.annotateKey({
    description: "When Peal sends the article, in UTC (ISO 8601).",
  }),
  timeZone: Schema.String.annotateKey({
    description: "The IANA time zone the article is scheduled in.",
  }),
};

export const ArticleStateSchema = Schema.Union([
  Schema.TaggedStruct("draft", {}),
  Schema.TaggedStruct("scheduled", scheduledFields),
  Schema.TaggedStruct("publishing", {
    ...scheduledFields,
    since: InstantSchema.annotateKey({
      description: "When Peal started sending it, in UTC (ISO 8601).",
    }),
  }),
  Schema.TaggedStruct("published", {
    ...scheduledFields,
    editedAt: Schema.NullOr(InstantSchema).annotateKey({
      description:
        "When Peal last sent it to the site again, in UTC (ISO 8601), or null.",
    }),
    permalink: Schema.NullOr(
      Schema.String.annotate({ format: "uri" })
    ).annotateKey({
      description:
        "The post's address on the site, or null when the site gave none.",
    }),
    platformPostId: Schema.String.annotateKey({
      description: "The post's id on the site.",
    }),
    publishedAt: InstantSchema.annotateKey({
      description: "When it was published, in UTC (ISO 8601).",
    }),
    removedAt: Schema.NullOr(InstantSchema).annotateKey({
      description:
        "When Peal moved it to the site's trash, in UTC (ISO 8601), or null.",
    }),
  }),
  Schema.TaggedStruct("failed", {
    ...scheduledFields,
    code: Schema.NullOr(Schema.String).annotateKey({
      description: "The site's own error code, for support, or null.",
    }),
    failedAt: InstantSchema.annotateKey({
      description: "When it failed, in UTC (ISO 8601).",
    }),
    reason: FailureReasonSchema.annotateKey({
      description: "Why it failed.",
    }),
  }),
  Schema.TaggedStruct("unconfirmed", {
    ...scheduledFields,
    attemptedAt: InstantSchema.annotateKey({
      description: "When Peal last tried to send it, in UTC (ISO 8601).",
    }),
    reason: UnconfirmedReasonSchema.annotateKey({
      description: "Why Peal cannot tell whether it reached the site.",
    }),
  }),
]).annotate({
  description:
    "Where an article stands. `draft`. `scheduled`: Peal sends it at `scheduledAt`, or at once for a site that publishes it itself. `publishing`: Peal is sending it. `published`: on the site, under its id there (`platformPostId`). `failed`, and why. `unconfirmed`: it may be on the site, which a member checks; Peal never sends it again on its own.",
  identifier: "ArticleState",
});

export type ArticleState = typeof ArticleStateSchema.Type;

export const ArticleSchema = Schema.Struct({
  authorId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The user id of the member who wrote it, or null when an API key did.",
  }),
  body: ArticleBodySchema.annotateKey({ description: "The article's body." }),
  categories: Schema.Array(Schema.String).annotateKey({
    description: "The categories' names, as the site shows them.",
  }),
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the website's channel.",
  }),
  coverMediaId: Schema.NullOr(mediaIdSchema).annotateKey({
    description:
      "The id of the image of the library that is the post's featured image, or null.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the article was created, in UTC (ISO 8601).",
  }),
  excerpt: Schema.NullOr(Schema.String).annotateKey({
    description: "The short summary the site shows with the post, or null.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The article's id.",
  }),
  siteStatus: ArticleSiteStatusSchema.annotateKey({
    description: "What the site makes of the article when Peal sends it.",
  }),
  state: ArticleStateSchema.annotateKey({
    description: "Where the article stands.",
  }),
  tags: Schema.Array(Schema.String).annotateKey({
    description: "The tags' names, as the site shows them.",
  }),
  title: Schema.String.annotateKey({ description: "The article's title." }),
  updatedAt: InstantSchema.annotateKey({
    description: "When the article last changed, in UTC (ISO 8601).",
  }),
}).annotate({
  description:
    "An article of the workspace: a post for one of its websites, with a title, a body, an excerpt, tags, categories and a cover.",
  identifier: "Article",
});

export type Article = typeof ArticleSchema.Type;

export const ArticlePageSchema = Schema.Struct({
  items: Schema.Array(ArticleSchema).annotateKey({
    description: "The page's articles, newest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The cursor of the next page, to pass as `cursor`. Null on the last page.",
  }),
}).annotate({
  description: "A page of the workspace's articles, newest first.",
  identifier: "ArticlePage",
});

export type ArticlePage = typeof ArticlePageSchema.Type;

const article = {
  articleId: Schema.String.annotate({
    description: "The article's id, as `articles.list` answers it.",
    format: "uuid",
  }),
};

const writeErrors = [
  Forbidden,
  PlanLimitReached,
  InvalidTimeZone,
  ArticleNotFound,
  ArticleRejected,
  ArticleStateConflict,
  ChannelNotFound,
  UnknownMedia,
] as const;

const siteErrors = [
  Forbidden,
  PlanLimitReached,
  ArticleNotFound,
  ArticleRejected,
  ArticleStateConflict,
  ArticleChangeRefused,
  UnknownMedia,
  PlatformUnreachable,
] as const;

/** A workspace's articles, for its websites. */
export class ArticlesApi extends HttpApiGroup.make("articles")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: {
        cursor: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "The `nextCursor` of the previous page, for the next one. Left out, the first page.",
          })
        ),
        // A query parameter of a named or a number schema keeps a
        // description given with `annotateKey` alone.
        limit: Schema.optionalKey(
          Schema.Int.check(
            Schema.isBetween({ maximum: maxArticlePageSize, minimum: 1 })
          )
        ).annotateKey({
          description: `How many articles to answer, from 1 to ${String(maxArticlePageSize)}. ${String(defaultArticlePageSize)} when left out.`,
        }),
        status: Schema.optionalKey(ArticleStateNameSchema).annotateKey({
          description:
            "Only the articles in this state. Left out, all of them.",
        }),
      },
      success: ArticlePageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the workspace's articles, newest first, ${defaultArticlePageSize} a page unless \`limit\` (at most ${maxArticlePageSize}) says otherwise, those in one \`status\` when it is given. Pass the page's \`nextCursor\` as \`cursor\` for the next. Needs post:read.`,
        summary: "List articles",
      })
    ),
    HttpApiEndpoint.get("get", "/:articleId", {
      error: [Forbidden, ArticleNotFound],
      headers: workspaceHeaders,
      params: article,
      success: ArticleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: "Reads an article. Needs post:read.",
        summary: "Get an article",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: writeErrors,
      headers: workspaceHeaders,

      payload: NewArticleSchema,
      success: ArticleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/channels/websites#articles",
          "Write an article"
        ),
        description:
          "Writes an article for one of the workspace's websites (a channel connected with connectSite): a draft, or scheduled at once with `schedule`. A scheduled article is checked as the site would take it (ArticleRejected lists every violation); its images are files of the workspace's library, ready (UnknownMedia otherwise), the cover an image. Refused (ArticleRejected `approvalRequired`) while your posts need an approval, which articles cannot have yet, and (PlanLimitReached) while the workspace holds more channels or members than its plan allows. Needs post:create, and post:schedule with `schedule`.",
        summary: "Create an article",
      })
    ),
    HttpApiEndpoint.patch("update", "/:articleId", {
      error: writeErrors,
      headers: workspaceHeaders,
      params: article,
      payload: ArticleInputSchema,
      success: ArticleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Replaces what a draft, a scheduled article or one that failed says. A scheduled article is checked again and keeps its time; it is refused (ArticleRejected `approvalRequired`) while your posts need an approval. Once on the site, use updateOnSite. Needs post:update.",
        summary: "Update an article",
      })
    ),
    HttpApiEndpoint.delete("delete", "/:articleId", {
      error: [Forbidden, ArticleNotFound, ArticleStateConflict],
      headers: workspaceHeaders,
      params: article,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Deletes the article from Peal, and its job when it waits to go out; never while it is being sent. A post already on the site stays there: unpublish it first. Needs post:delete.",
        summary: "Delete an article",
      })
    ),
    HttpApiEndpoint.post("schedule", "/:articleId/schedule", {
      error: writeErrors,
      headers: workspaceHeaders,
      params: article,
      payload: ArticleTimeSchema,
      success: ArticleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/channels/websites#send",
          "Send an article"
        ),
        description:
          "Schedules a draft, moves a scheduled article, or schedules one that failed again: Peal sends it at `at`, or now without it, and the site makes it what `siteStatus` says. With `future`, the site publishes it at `at`, which must be ahead, and Peal sends it at once. Everything is checked as the site would take it. What goes out is public, and cannot be taken back from Peal but by unpublishing it. Refused (ArticleRejected `approvalRequired`) while your posts need an approval, which articles cannot have yet, and (PlanLimitReached) while the workspace holds more channels or members than its plan allows. Needs post:schedule.",
        summary: "Schedule an article",
      })
    ),
    HttpApiEndpoint.post("unschedule", "/:articleId/unschedule", {
      error: [Forbidden, ArticleNotFound, ArticleStateConflict],
      headers: workspaceHeaders,
      params: article,
      success: ArticleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Takes a scheduled article back to draft: nothing is sent. Needs post:schedule.",
        summary: "Unschedule an article",
      })
    ),
    HttpApiEndpoint.post("retry", "/:articleId/retry", {
      error: writeErrors,
      headers: workspaceHeaders,
      params: article,
      success: ArticleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/channels/websites#lost-answer",
          "When the site's answer is lost"
        ),
        description:
          "Sends a failed article again now, or one that was unconfirmed once a member checked it is not on the site: Peal never sends an unconfirmed article again on its own. Refused (ArticleRejected `approvalRequired`) while your posts need an approval, which articles cannot have yet, and (PlanLimitReached) while the workspace holds more channels or members than its plan allows. Needs post:schedule.",
        summary: "Send an article again",
      })
    ),
    HttpApiEndpoint.post("unpublish", "/:articleId/unpublish", {
      error: siteErrors,
      headers: workspaceHeaders,
      params: article,
      success: ArticleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/channels/websites#on-site",
          "Once it's on the site"
        ),
        description:
          "Moves the article's post to the site's trash, where the site keeps it for a while (30 days by default on WordPress) before deleting it; it stays published in Peal, with `removedAt`. Needs post:publish; an OAuth client needs the scope workspace:publish.",
        summary: "Unpublish an article",
      })
    ),
    HttpApiEndpoint.post("updateOnSite", "/:articleId/site", {
      error: siteErrors,
      headers: workspaceHeaders,
      params: article,
      payload: ArticleInputSchema,
      success: ArticleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/channels/websites#on-site",
          "Once it's on the site"
        ),
        description:
          "Replaces what the article's post says on the site (title, body, excerpt, tags, categories, cover), at once: the site keeps its status and its date, and files it has already are not sent again; a cover or an excerpt removed is removed there. Refused (ArticleRejected `approvalRequired`) while your posts need an approval, which articles cannot have yet, and (PlanLimitReached) while the workspace holds more channels or members than its plan allows. Needs post:publish; an OAuth client needs the scope workspace:publish.",
        summary: "Update an article on its site",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/articles") {}
