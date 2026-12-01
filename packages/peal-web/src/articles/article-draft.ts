import type { JSONContent } from "@tiptap/core";
import { Cause, Exit, Option, Schema } from "effect";
import type { DateTime } from "effect";
import { Body } from "peal-domain-blogs/Article/Body";
import type { Content, SiteStatus } from "peal-domain-blogs/Article/Content";
import { Violation } from "peal-domain-blogs/Article/SiteRules";
import type { When } from "peal-domain-blogs/Schedule/Schedule";
import { TimeZone } from "peal-domain-blogs/Schedule/TimeZone";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

import type { Article } from "#articles/api.ts";
import { instantOf, wallClockOf } from "#posts/zoned-time.ts";

// What the article's editor holds, and how it becomes what the blogs
// model takes.

/** The editor's fields, as the member fills them. */
export interface ArticleDraft {
  readonly body: JSONContent;
  /** Names separated by commas. */
  readonly categories: string;
  /** The website it is written for. */
  readonly site: string;
  /** A file of the library, the site's featured image. */
  readonly cover: string | null;
  readonly excerpt: string;
  readonly siteStatus: SiteStatus;
  /** Names separated by commas. */
  readonly tags: string;
  /** The wall-clock time, as a `datetime-local` input holds it, or "". */
  readonly time: string;
  readonly title: string;
}

const encodeBody = Schema.encodeSync(Body);

const decodeBlocks = Schema.decodeUnknownOption(
  Schema.Array(Schema.Record(Schema.String, Schema.Json))
);

// The body the model holds, as the editor's document: the model keeps the
// editor's own JSON, to its allow-list.
const documentOf = (article: Article | undefined): JSONContent => ({
  content: Option.getOrElse(
    decodeBlocks(
      article === undefined ? [] : encodeBody(article.content.body).content
    ),
    () => []
  ).map((block) => ({ ...block })),
  type: "doc",
});

const padded = (value: number, length = 2) =>
  String(value).padStart(length, "0");

// The wall-clock time an article goes out at, as the input holds it.
const timeOf = (article: Article | undefined, timeZone: string): string => {
  const status = article?.status;

  if (status === undefined || status._tag === "Draft") {
    return "";
  }

  return wallClockOf(status.schedule.at, timeZone).pipe(
    Option.map(
      ({ date, time }) =>
        `${padded(date.year, 4)}-${padded(date.month)}-${padded(date.day)}T${padded(time.hour)}:${padded(time.minute)}`
    ),
    Option.getOrElse(() => "")
  );
};

/** The editor's fields for the article, or for a new one on `site`. */
export const draftOf = (
  article: Article | undefined,
  site: string,
  timeZone: string
): ArticleDraft => ({
  body: documentOf(article),
  categories: article?.content.categories.join(", ") ?? "",
  cover: article?.content.coverId ?? null,
  excerpt: article?.content.excerpt ?? "",
  site: article?.socialAccountId ?? site,
  siteStatus: article?.content.siteStatus ?? "publish",
  tags: article?.content.tags.join(", ") ?? "",
  time: timeOf(article, timeZone),
  title: article?.content.title ?? "",
});

const namesOf = (written: string): string[] =>
  written
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");

const decodeBody = Schema.decodeUnknownOption(Body);

/**
 * What the article says, as the model takes it; none when the body holds
 * something the model's allow-list refuses.
 */
export const contentOf = (draft: ArticleDraft): Option.Option<Content> =>
  decodeBody({ content: draft.body.content ?? [], type: "doc" }).pipe(
    Option.map((body) => ({
      body,
      categories: namesOf(draft.categories),
      coverId: draft.cover === null ? null : MediaAssetId.make(draft.cover),
      excerpt: draft.excerpt.trim() === "" ? null : draft.excerpt,
      siteStatus: draft.siteStatus,
      tags: namesOf(draft.tags),
      title: draft.title,
    }))
  );

const localPattern =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2})$/u;

// The instant the input names in the zone, if it names one.
const instantFrom = (
  local: string,
  timeZone: string
): Option.Option<DateTime.Utc> => {
  const parts = localPattern.exec(local)?.groups;

  if (parts === undefined) {
    return Option.none();
  }

  return instantOf(
    {
      date: {
        day: Number(parts["day"]),
        month: Number(parts["month"]),
        year: Number(parts["year"]),
      },
      time: { hour: Number(parts["hour"]), minute: Number(parts["minute"]) },
    },
    timeZone
  );
};

const decodeZone = Schema.decodeUnknownOption(TimeZone);

/**
 * When the article goes out, as the model takes it: at the time, or now,
 * in the reader's zone; none for a zone the model does not know.
 */
export const whenOf = (
  draft: ArticleDraft,
  timeZone: string
): Option.Option<When> =>
  decodeZone(timeZone).pipe(
    Option.map((zone): When =>
      Option.match(instantFrom(draft.time, timeZone), {
        onNone: (): When => ({ _tag: "Now", timeZone: zone }),
        onSome: (at): When => ({ _tag: "Instant", at, timeZone: zone }),
      })
    )
  );

/** The errors the editor words, by tag; any other is unknown. */
export const ArticleErrorTagSchema = Schema.Literals([
  "ArticleExists",
  "ArticleNotFound",
  "CallInFlight",
  "Forbidden",
  "InvalidTimeZone",
  "InvalidTransition",
  "PlanLimitReached",
  "SiteNotFound",
  "UnknownMedia",
  "UnknownOutcome",
]);

export type ArticleErrorTag = typeof ArticleErrorTagSchema.Type;

/**
 * What keeps an article from going out, by the words the editor gives
 * it: the site's rules, and a body the model's allow-list refuses.
 */
export type ViolationKey = Violation["_tag"] | "bodyInvalid";

/** How a request about an article failed, as the editor tells it. */
export type ArticleFailure =
  | { readonly _tag: "error"; readonly key: ArticleErrorTag | "unknown" }
  | {
      readonly _tag: "violations";
      readonly violations: readonly ViolationKey[];
    };

const decodeRejected = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.Literal("ArticleRejected"),
    violations: Schema.Array(Violation),
  })
);

const decodeTag = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.String })
);

const isErrorTag = Schema.is(ArticleErrorTagSchema);

// The model's refusals, by the words the editor gives them.
const aliases = new Map<string, ArticleErrorTag>([
  ["MissingPermission", "Forbidden"],
]);

/** What the request ended with, for the editor to word: none when it worked. */
export const articleFailureOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<ArticleFailure> => {
  if (Exit.isSuccess(exit)) {
    return Option.none();
  }

  const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

  return Option.some(
    Option.match(decodeRejected(failure), {
      onNone: (): ArticleFailure => {
        const tag = Option.match(decodeTag(failure), {
          onNone: () => "unknown",
          onSome: ({ _tag }) => aliases.get(_tag) ?? _tag,
        });

        return { _tag: "error", key: isErrorTag(tag) ? tag : "unknown" };
      },
      onSome: ({ violations }) => ({
        _tag: "violations",
        violations: violations.map(({ _tag }) => _tag),
      }),
    })
  );
};
