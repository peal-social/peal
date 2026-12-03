import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { Schedule } from "../Schedule/Schedule.ts";
import { assetsOf, textLengthOf } from "./Body.ts";
import type { Content } from "./Content.ts";

// From packages/peal-server/src/articles/domain/site-rules.ts and
// article.ts (`articleViolations`) on main.

/**
 * The websites a social account is connected on, whose social accounts take articles. A
 * copy of the social accounts model's `SitePlatform`, which belongs in
 * `peal-domain-shared`: keep the two equal until it moves.
 */
export const SitePlatform = Schema.Literals(["wordpress", "devto", "hashnode", "wordpressCom"]);
export type SitePlatform = typeof SitePlatform.Type;

/** What keeps an article from going out, all of it reported at once. */
export const Violation = Schema.Union([
  Schema.TaggedStruct("titleMissing", {}),
  Schema.TaggedStruct("titleTooLong", { maximum: Schema.Int }),
  Schema.TaggedStruct("bodyMissing", {}),
  Schema.TaggedStruct("excerptTooLong", { maximum: Schema.Int }),
  Schema.TaggedStruct("tooManyTerms", {
    field: Schema.Literals(["categories", "tags"]),
    maximum: Schema.Int,
  }),
  Schema.TaggedStruct("termInvalid", { field: Schema.Literals(["categories", "tags"]) }),
  // The site publishes it at its time itself, and that time has passed.
  Schema.TaggedStruct("siteTimeInPast", {}),
  // The site cannot publish it at a time itself (Hashnode).
  Schema.TaggedStruct("siteStatusNotTaken", {
    status: Schema.Literals(["publish", "draft", "future"]),
  }),
  Schema.TaggedStruct("timeInPast", {}),
  Schema.TaggedStruct("coverNotImage", {}),
  // The workspace's posts wait for an approval, and articles have none:
  // someone whose posts go out without one sends it.
  Schema.TaggedStruct("approvalRequired", {}),
]);
export type Violation = typeof Violation.Type;

/**
 * What a kind of website takes of an article: the longest title, how many
 * tags and categories, what a tag's name may hold, and whether the site
 * publishes at a time itself.
 */
export interface Rules {
  readonly maxCategories: number;
  readonly maxTags: number;
  readonly maxTitleLength: number;
  readonly takesFuture: boolean;
  readonly takesTag: (name: string) => boolean;
}

/** The longest excerpt. */
export const maxExcerptLength = 1000;

/** The longest name of a tag or a category (WordPress keeps 200). */
export const maxTermLength = 200;

/** The most tags, and the most categories, a WordPress article names. */
export const maxTerms = 20;

/** The longest title a WordPress article takes. */
export const maxTitleLength = 500;

// DEV (Forem): four tags at most, each letters and digits only, 30
// characters at most; a title of 128 characters at most; no categories.
const devtoTag = /^[\p{L}\p{N}]{1,30}$/u;

/** A tag's slug on Hashnode: its letters and digits, words by hyphens. */
export const hashnodeSlugOf = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/gu, "")
    .replaceAll(/[^\p{L}\p{N}]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");

const takesTerm = (name: string) => name.trim() !== "" && name.length <= maxTermLength;

const wordpress: Rules = {
  maxCategories: maxTerms,
  maxTags: maxTerms,
  maxTitleLength,
  takesFuture: true,
  takesTag: takesTerm,
};

/** Each kind of website's rules. */
export const rulesOf: Readonly<Record<SitePlatform, Rules>> = {
  devto: {
    maxCategories: 0,
    maxTags: 4,
    maxTitleLength: 128,
    takesFuture: true,
    takesTag: (name) => devtoTag.test(name.trim()),
  },
  // Hashnode: 15 tags named by a slug, no categories, and no way for its
  // API to publish a post at a time.
  hashnode: {
    maxCategories: 0,
    maxTags: 15,
    maxTitleLength,
    takesFuture: false,
    takesTag: (name) => hashnodeSlugOf(name) !== "" && name.length <= 100,
  },
  wordpress,
  // WordPress.com runs WordPress: its sites take what WordPress does.
  wordpressCom: wordpress,
};

const termViolations = (
  field: "categories" | "tags",
  names: ReadonlyArray<string>,
  maximum: number,
  takes: (name: string) => boolean,
): ReadonlyArray<Violation> => [
  ...(names.length > maximum ? [{ _tag: "tooManyTerms", field, maximum } as const] : []),
  ...(names.some((name) => !takes(name)) ? [{ _tag: "termInvalid", field } as const] : []),
];

/**
 * What would keep the article from going out at `schedule` on a site of
 * `platform`: checked when it is scheduled or updated on its site, never
 * while it is a draft.
 */
export const violationsOf = (
  content: Content,
  platform: SitePlatform,
  schedule: Schedule,
  now: DateTime.Utc,
): ReadonlyArray<Violation> => {
  const rules = rulesOf[platform];
  return [
    ...(content.title.trim() === "" ? [{ _tag: "titleMissing" } as const] : []),
    ...(content.title.length > rules.maxTitleLength
      ? [{ _tag: "titleTooLong", maximum: rules.maxTitleLength } as const]
      : []),
    ...(textLengthOf(content.body) === 0 && assetsOf(content.body).length === 0
      ? [{ _tag: "bodyMissing" } as const]
      : []),
    ...((content.excerpt ?? "").length > maxExcerptLength
      ? [{ _tag: "excerptTooLong", maximum: maxExcerptLength } as const]
      : []),
    ...termViolations("tags", content.tags, rules.maxTags, rules.takesTag),
    ...termViolations("categories", content.categories, rules.maxCategories, takesTerm),
    ...(content.siteStatus === "future" && !rules.takesFuture
      ? [{ _tag: "siteStatusNotTaken", status: "future" } as const]
      : []),
    ...(content.siteStatus === "future" && !DateTime.isGreaterThan(schedule.at, now)
      ? [{ _tag: "siteTimeInPast" } as const]
      : []),
  ];
};
