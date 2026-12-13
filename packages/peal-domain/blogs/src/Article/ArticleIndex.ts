import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ArticleId } from "./Article.id.ts";
import { SitePlatform } from "./SiteRules.ts";

/** Where an article stands on the list, by the names of `Status`. */
export const Listed = Schema.Literals([
  "draft",
  "scheduled",
  "publishing",
  "published",
  "failed",
  "unconfirmed",
]);
export type Listed = typeof Listed.Type;

/**
 * One article on its workspace's list: its title, to show the row, and
 * where it stands. Its body, excerpt, tags and files are in its `Details`.
 */
export const ArticleRow = Schema.Struct({
  articleId: ArticleId,
  workspaceId: WorkspaceId,
  /** The website (a social account on a site platform) it is written for. */
  socialAccountId: SocialAccountId,
  platform: SitePlatform,
  title: Schema.String,
  status: Listed,
  /** When it goes or went out; null for a draft that never had a time. */
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Whether Peal took its post off the site. */
  unpublished: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
});
export type ArticleRow = typeof ArticleRow.Type;

/** What a change of an article writes: the fields it moves. */
export type ArticleChange = Partial<
  Pick<ArticleRow, "title" | "status" | "scheduledAt" | "unpublished">
>;

/** What a list asks for: one status, one website, or all. */
export interface Filter {
  readonly status: Option.Option<Listed>;
  readonly socialAccountId: Option.Option<SocialAccountId>;
}

/** Where a page ends, newest first: the last article's time, then its id. */
const PageEnd = Schema.Struct({ createdAt: Schema.Finite, id: Schema.String });
export type PageEnd = typeof PageEnd.Type;
const PageCursor = pageCursor(PageEnd);

export const cursorOf = (row: ArticleRow): string =>
  PageCursor.encode({
    createdAt: DateTime.toEpochMillis(row.createdAt),
    id: row.articleId,
  });

/** Where the next page starts; none for a string that is no cursor of this list. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/**
 * Every workspace's articles, outside the model: the `ArticleLedger`
 * projection writes it, the `List` query reads it, and the server reads it
 * to find the articles a deleted file is taken off (`ForgetAsset`) and
 * those a workspace's erasure deletes (`EraseArticle`). The files an
 * article shows are kept as a superset: a pending update's files join them
 * until the article is deleted, and taking off a file no longer shown
 * changes nothing. Production backs it with Postgres; stories and tests
 * with memory.
 */
export class ArticleIndex extends Context.Service<
  ArticleIndex,
  {
    /** Keeps an article just written; one the index has stays as it is. */
    readonly insert: (row: ArticleRow) => Effect.Effect<void>;
    /** Moves an article; an unknown article changes nothing. */
    readonly update: (articleId: ArticleId, change: ArticleChange) => Effect.Effect<void>;
    /** Forgets a deleted article, and the files it showed. */
    readonly remove: (articleId: ArticleId) => Effect.Effect<void>;
    /** One page of a workspace's articles, newest first. */
    readonly page: (
      workspaceId: WorkspaceId,
      filter: Filter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<ArticleRow>>;
    /** An update of the article's post asks for this title: kept aside until the site takes it. */
    readonly stage: (articleId: ArticleId, title: string) => Effect.Effect<void>;
    /** The site took the update: the title kept aside becomes the article's; false drops it. */
    readonly settle: (articleId: ArticleId, taken: boolean) => Effect.Effect<void>;
    /** The article shows these files too. */
    readonly show: (
      articleId: ArticleId,
      assetIds: ReadonlyArray<MediaAssetId>,
    ) => Effect.Effect<void>;
    /** The article no longer shows this file. */
    readonly hide: (articleId: ArticleId, assetId: MediaAssetId) => Effect.Effect<void>;
    /** The workspace's articles that show the file. */
    readonly showing: (
      workspaceId: WorkspaceId,
      assetId: MediaAssetId,
    ) => Effect.Effect<ReadonlyArray<ArticleId>>;
    /** Every article of the workspace. */
    readonly ofWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<ArticleId>>;
  }
>()("Peal/Blogs/ArticleIndex") {}

const newestFirst = (a: ArticleRow, b: ArticleRow): number => {
  const delta = DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt);
  if (delta !== 0) return delta;
  if (a.articleId < b.articleId) return 1;
  if (a.articleId > b.articleId) return -1;
  return 0;
};

const after =
  (end: PageEnd) =>
  (row: ArticleRow): boolean => {
    const at = DateTime.toEpochMillis(row.createdAt);
    return at < end.createdAt || (at === end.createdAt && row.articleId < end.id);
  };

const wanted = <A>(option: Option.Option<A>, value: A) =>
  Option.match(option, { onNone: () => true, onSome: (one) => one === value });

/** An index in memory, for stories and tests. */
export const memoryArticleIndex = () => {
  const rows = new Map<string, ArticleRow>();
  const shown = new Map<string, Set<MediaAssetId>>();
  const staged = new Map<string, string>();
  return Layer.succeed(ArticleIndex, {
    insert: (row) =>
      Effect.sync(() => {
        if (!rows.has(row.articleId)) rows.set(row.articleId, row);
      }),
    update: (articleId, change) =>
      Effect.sync(() => {
        const row = rows.get(articleId);
        if (row !== undefined) rows.set(articleId, { ...row, ...change });
      }),
    remove: (articleId) =>
      Effect.sync(() => {
        rows.delete(articleId);
        shown.delete(articleId);
        staged.delete(articleId);
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const found = [...rows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              wanted(filter.status, row.status) &&
              wanted(filter.socialAccountId, row.socialAccountId),
          )
          .sort(newestFirst)
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: after }));
        const entries = found.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries,
          cursor: found.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    stage: (articleId, title) =>
      Effect.sync(() => {
        if (rows.has(articleId)) staged.set(articleId, title);
      }),
    settle: (articleId, taken) =>
      Effect.sync(() => {
        const title = staged.get(articleId);
        const row = rows.get(articleId);
        staged.delete(articleId);
        if (taken && title !== undefined && row !== undefined)
          rows.set(articleId, { ...row, title });
      }),
    show: (articleId, assetIds) =>
      Effect.sync(() => {
        const set = shown.get(articleId) ?? new Set<MediaAssetId>();
        for (const assetId of assetIds) set.add(assetId);
        shown.set(articleId, set);
      }),
    hide: (articleId, assetId) => Effect.sync(() => void shown.get(articleId)?.delete(assetId)),
    showing: (workspaceId, assetId) =>
      Effect.sync(() =>
        shown
          .entries()
          .filter(
            ([articleId, set]) =>
              set.has(assetId) && rows.get(articleId)?.workspaceId === workspaceId,
          )
          .map(([articleId]) => ArticleId.make(articleId))
          .toArray()
          .sort(),
      ),
    ofWorkspace: (workspaceId) =>
      Effect.sync(() =>
        rows
          .values()
          .filter((row) => row.workspaceId === workspaceId)
          .map((row) => row.articleId)
          .toArray()
          .sort(),
      ),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryArticleIndex = Layer.suspend(memoryArticleIndex);
