import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import {
  ArticleIndex,
  type ArticleRow,
  MemoryArticleIndex,
  parseCursor,
} from "peal-domain-blogs/Article/ArticleIndex";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleArticleIndex, DrizzleSiteFiles } from "../../src/Blogs/DrizzleStores.ts";
import { MemorySiteFiles, SiteFiles } from "../../src/Blogs/SiteFiles.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite per port, each run against every implementation.
const implementations: ReadonlyArray<
  readonly [string, Layer.Layer<ArticleIndex | SiteFiles>, boolean]
> = [
  ["memory", Layer.mergeAll(MemoryArticleIndex, MemorySiteFiles), true],
  [
    "drizzle",
    Layer.mergeAll(DrizzleArticleIndex(url), DrizzleSiteFiles(url)).pipe(Layer.provide(Migrated)),
    databaseUrl !== "",
  ],
];

const blog = SocialAccountId.make("social-account-blog");
const all = { status: Option.none(), socialAccountId: Option.none() };
const first = (take: number) => ({ after: Option.none(), take });

const rowOf = (
  workspaceId: WorkspaceId,
  at: string,
  over: Partial<ArticleRow> = {},
): ArticleRow => ({
  articleId: ArticleId.make(`article-${unique()}`),
  workspaceId,
  socialAccountId: blog,
  platform: "wordpress",
  title: "A synthetic title",
  status: "draft",
  scheduledAt: null,
  unpublished: false,
  createdAt: DateTime.makeUnsafe(at),
  ...over,
});

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `ArticleIndex and SiteFiles: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect(
          "keeps an article once, moves only the fields a change names, and forgets it",
          () =>
            Effect.gen(function* () {
              const index = yield* ArticleIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const row = rowOf(ws, "2026-11-20T10:00:00.250Z");
              yield* index.insert(row);
              yield* index.insert({ ...row, title: "Another" });
              const at = DateTime.makeUnsafe("2026-11-21T08:30:00Z");
              yield* index.update(row.articleId, { status: "scheduled", scheduledAt: at });
              yield* index.update(row.articleId, { status: "published", unpublished: true });
              yield* index.update(ArticleId.make(`article-${unique()}`), { status: "failed" });
              const page = yield* index.page(ws, all, first(10));
              assert.deepStrictEqual(page.entries, [
                { ...row, status: "published", unpublished: true, scheduledAt: at },
              ]);
              yield* index.remove(row.articleId);
              assert.deepStrictEqual((yield* index.page(ws, all, first(10))).entries, []);
            }),
        );

        it.effect("an update's title is kept aside until the site takes it", () =>
          Effect.gen(function* () {
            const index = yield* ArticleIndex;
            const ws = WorkspaceId.make(`ws-${unique()}`);
            const row = rowOf(ws, "2026-11-20T10:00:00Z");
            yield* index.insert(row);
            yield* index.stage(row.articleId, "Refused title");
            yield* index.settle(row.articleId, false);
            yield* index.settle(row.articleId, true);
            assert.strictEqual(
              (yield* index.page(ws, all, first(1))).entries[0]?.title,
              "A synthetic title",
            );
            yield* index.stage(row.articleId, "Taken title");
            yield* index.settle(row.articleId, true);
            assert.strictEqual(
              (yield* index.page(ws, all, first(1))).entries[0]?.title,
              "Taken title",
            );
          }),
        );

        it.effect(
          "lists a workspace's articles only, newest first, by status or website, and pages by cursor",
          () =>
            Effect.gen(function* () {
              const index = yield* ArticleIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const other = SocialAccountId.make(`social-account-${unique()}`);
              const old = rowOf(ws, "2026-11-18T10:00:00Z", { status: "scheduled" });
              const mid = rowOf(ws, "2026-11-19T10:00:00Z", { socialAccountId: other });
              const recent = rowOf(ws, "2026-11-20T10:00:00Z", { status: "scheduled" });
              for (const row of [
                old,
                mid,
                recent,
                rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-21T10:00:00Z"),
              ]) {
                yield* index.insert(row);
              }
              const one = yield* index.page(ws, all, first(2));
              assert.deepStrictEqual(
                one.entries.map((row) => row.articleId),
                [recent.articleId, mid.articleId],
              );
              const two = yield* index.page(ws, all, { after: parseCursor(one.cursor), take: 2 });
              assert.deepStrictEqual(
                two.entries.map((row) => row.articleId),
                [old.articleId],
              );
              assert.isNull(two.cursor);
              const scheduled = yield* index.page(
                ws,
                { ...all, status: Option.some("scheduled") },
                first(10),
              );
              assert.deepStrictEqual(
                scheduled.entries.map((row) => row.articleId),
                [recent.articleId, old.articleId],
              );
              const ofOther = yield* index.page(
                ws,
                { ...all, socialAccountId: Option.some(other) },
                first(10),
              );
              assert.deepStrictEqual(
                ofOther.entries.map((row) => row.articleId),
                [mid.articleId],
              );
              const workspaceArticles = yield* index.ofWorkspace(ws);
              assert.deepStrictEqual(
                workspaceArticles,
                [old, mid, recent].map((row) => row.articleId).sort(),
              );
            }),
        );

        it.effect("finds the workspace's articles that show a file, until they no longer do", () =>
          Effect.gen(function* () {
            const index = yield* ArticleIndex;
            const ws = WorkspaceId.make(`ws-${unique()}`);
            const file = MediaAssetId.make(`asset-${unique()}`);
            const a = rowOf(ws, "2026-11-20T10:00:00Z");
            const b = rowOf(ws, "2026-11-20T11:00:00Z");
            const elsewhere = rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-20T12:00:00Z");
            for (const row of [a, b, elsewhere]) {
              yield* index.insert(row);
              yield* index.show(row.articleId, [file]);
            }
            yield* index.show(a.articleId, [file]);
            const showingBefore = yield* index.showing(ws, file);
            assert.deepStrictEqual(showingBefore, [a.articleId, b.articleId].sort());
            yield* index.hide(a.articleId, file);
            yield* index.remove(b.articleId);
            const showingAfter = yield* index.showing(ws, file);
            assert.deepStrictEqual(showingAfter, []);
          }),
        );

        it.effect("keeps the first answer a site gave for a file", () =>
          Effect.gen(function* () {
            const files = yield* SiteFiles;
            const account = SocialAccountId.make(`social-account-${unique()}`);
            const file = MediaAssetId.make(`asset-${unique()}`);
            const initial = yield* files.get(account, file);
            assert.isTrue(Option.isNone(initial));
            yield* files.put(account, file, {
              siteMediaId: "41",
              url: "https://site.example.test/a.png",
            });
            yield* files.put(account, file, {
              siteMediaId: "42",
              url: "https://site.example.test/b.png",
            });
            const stored = yield* files.get(account, file);
            assert.deepStrictEqual(
              stored,
              Option.some({ siteMediaId: "41", url: "https://site.example.test/a.png" }),
            );
            const otherAccountFile = yield* files.get(
              SocialAccountId.make(`social-account-${unique()}`),
              file,
            );
            assert.isTrue(Option.isNone(otherAccountFile));
          }),
        );
      });
    },
  );
}
