import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { assetsShown, type Content } from "peal-domain-blogs/Article/Content";
import type { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import type { Absent, Live, Unknown } from "peal-domain-blogs/Send/Call";
import { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { articleHtml } from "./ArticleHtml.ts";
import { articleMarkdown } from "./ArticleMarkdown.ts";
import { type Refusal, type SiteAdapter, type SiteCall, type SiteChange, SiteAdapters, type TakenFiles } from "./SiteAdapters.ts";

/**
 * How the fake site answers the next calls, whatever they are: it takes
 * them (`answer`), refuses them as sent (`refuse`), is down (`unavailable`),
 * or takes them and its answer never comes back (`lose`): the post is
 * made, changed or taken off, and the server cannot know.
 */
export const FakeSiteMode = Schema.Literals(["answer", "refuse", "unavailable", "lose"]);
export type FakeSiteMode = typeof FakeSiteMode.Type;

/** A post the fake site holds: what it was sent, in the format its platform takes, and what became of it. */
export interface FakeSitePost {
  readonly platformPostId: string;
  readonly socialAccountId: string;
  /** The key of the call that made it; null for one planted, made by someone else. */
  readonly idempotencyKey: string | null;
  readonly title: string;
  /** The body as the site took it: HTML, or Markdown for DEV and Hashnode. */
  readonly body: string;
  readonly status: string;
  readonly madeAt: DateTime.Utc;
  readonly removed: boolean;
  readonly updates: number;
}

/** How many calls of each kind reached it, taken or not, and how many files it took. */
export interface FakeSiteCalls {
  readonly publish: number;
  readonly resume: number;
  readonly find: number;
  readonly unpublish: number;
  readonly update: number;
  readonly uploads: number;
}

/** The fake site's controls and what it holds. */
export class FakeSite extends Context.Service<
  FakeSite,
  {
    readonly set: (mode: FakeSiteMode) => Effect.Effect<void>;
    /** A post someone else made on the social account's site, now: another article's, or one by hand. */
    readonly plant: (socialAccountId: string, title: string) => Effect.Effect<string>;
    /** Every post it holds, in order. */
    readonly posts: Effect.Effect<ReadonlyArray<FakeSitePost>>;
    readonly calls: Effect.Effect<FakeSiteCalls>;
  }
>()("Peal/Blogs/FakeSite") {}

const formatOf = (platform: SitePlatform, content: Content, images: ReadonlyMap<MediaAssetId, string>) => {
  switch (platform) {
    case "wordpress":
    case "wordpressCom":
      return articleHtml(content.body, images);
    case "devto":
      return articleMarkdown(content.body, images, "forem");
    case "hashnode":
      return articleMarkdown(content.body, images, "commonmark");
  }
};

/**
 * Websites in memory, for tests and the local entry: one adapter for the
 * four site platforms, registered only when `registered`, and otherwise
 * kept out of the registry, which then has no adapter at all: never a real
 * site. It writes each body with the server's own writers, takes each file
 * once per social account (`files`), and searches by title, as the real
 * adapters did, so a resumed call finds the post it made, and a planted one
 * with the same title makes the search find several.
 */
export const fakeSite = (registered: boolean) =>
  Layer.effectContext(
    Effect.sync(() => {
      let mode: FakeSiteMode = "answer";
      let made = 0;
      const posts: Array<FakeSitePost> = [];
      const calls = { publish: 0, resume: 0, find: 0, unpublish: 0, update: 0, uploads: 0 };

      const refusal = (): Option.Option<Refusal> =>
        mode === "refuse"
          ? Option.some(new BadRequest({ code: "fakeRefused" }))
          : mode === "unavailable"
            ? Option.some(new PlatformUnavailable({ code: "fakeDown" }))
            : Option.none();
      const refused = Effect.suspend(() => Option.match(refusal(), { onNone: () => Effect.void, onSome: Effect.fail }));
      // The change was made; the answer is lost on the way back.
      const answered = Effect.suspend(() =>
        mode === "lose" ? Effect.die(new Error("the fake site's answer was lost")) : Effect.void,
      );

      const upload = (platform: SitePlatform, content: Content, files: TakenFiles) =>
        Effect.gen(function* () {
          const images = new Map<MediaAssetId, string>();
          for (const assetId of assetsShown(content)) {
            const taken = yield* files.get(assetId);
            if (Option.isSome(taken)) {
              images.set(assetId, taken.value.url);
              continue;
            }
            calls.uploads += 1;
            const url = `https://${platform}.fake.invalid/media/${assetId}`;
            yield* files.put(assetId, { siteMediaId: `media-${calls.uploads}`, url });
            images.set(assetId, url);
          }
          return images;
        });

      const make = (socialAccountId: string, idempotencyKey: string | null, title: string, body: string, status: string) =>
        Effect.map(DateTime.now, (madeAt) => {
          made += 1;
          const post: FakeSitePost = {
            platformPostId: `site-post-${made}`,
            socialAccountId,
            idempotencyKey,
            title,
            body,
            status,
            madeAt,
            removed: false,
            updates: 0,
          };
          posts.push(post);
          return post;
        });

      const live = (post: FakeSitePost, found: boolean): Live => ({
        _tag: "Live",
        platformPostId: post.platformPostId,
        permalink: `https://fake.invalid/${post.platformPostId}`,
        found,
      });

      const search = (call: SiteCall, from: DateTime.Utc) =>
        posts.filter(
          (post) =>
            post.socialAccountId === call.socialAccountId &&
            !post.removed &&
            post.title === call.content.title &&
            DateTime.toEpochMillis(post.madeAt) >= DateTime.toEpochMillis(from),
        );

      const replace = (platformPostId: string, change: (post: FakeSitePost) => FakeSitePost) => {
        const at = posts.findIndex((post) => post.platformPostId === platformPostId);
        const post = posts[at];
        if (post !== undefined) posts[at] = change(post);
        return post;
      };

      const adapter: SiteAdapter = {
        publish: (call) =>
          Effect.gen(function* () {
            calls.publish += 1;
            yield* refused;
            const images = yield* upload(call.platform, call.content, call.files);
            const post = yield* make(
              call.socialAccountId,
              call.idempotencyKey,
              call.content.title,
              formatOf(call.platform, call.content, images),
              call.content.siteStatus,
            );
            yield* answered;
            return live(post, false);
          }),
        resume: (call) =>
          Effect.gen(function* () {
            calls.resume += 1;
            yield* refused;
            const found = search(call, call.startedAt);
            const [only] = found;
            if (found.length === 1 && only !== undefined) return live(only, true);
            return { _tag: "Unknown", reason: found.length > 1 ? "severalOnSite" : "interrupted" } satisfies Unknown;
          }),
        find: (call) =>
          Effect.gen(function* () {
            calls.find += 1;
            yield* refused;
            const found = search(call, call.since);
            const [only] = found;
            if (found.length === 0) return { _tag: "Absent" } satisfies Absent;
            if (found.length === 1 && only !== undefined) return live(only, true);
            return { _tag: "Unknown", reason: "severalOnSite" } satisfies Unknown;
          }),
        unpublish: (call: SiteChange) =>
          Effect.gen(function* () {
            calls.unpublish += 1;
            yield* refused;
            // A post gone already is done.
            replace(call.platformPostId, (post) => ({ ...post, removed: true }));
            yield* answered;
          }),
        update: (call: SiteChange) =>
          Effect.gen(function* () {
            calls.update += 1;
            yield* refused;
            const content = call.content;
            if (content === null) return yield* new BadRequest({ code: "noPendingUpdate" });
            const images = yield* upload(call.platform, content, call.files);
            const body = formatOf(call.platform, content, images);
            const post = replace(call.platformPostId, (post) => ({
              ...post,
              title: content.title,
              body,
              updates: post.updates + 1,
            }));
            if (post === undefined) return yield* new BadRequest({ code: "postNotFound" });
            yield* answered;
          }),
      };

      const controls = FakeSite.of({
        set: (next) => Effect.sync(() => void (mode = next)),
        plant: (socialAccountId, title) =>
          Effect.map(make(socialAccountId, null, title, "<p>Made by someone else.</p>", "publish"), (post) => post.platformPostId),
        posts: Effect.sync(() => [...posts]),
        calls: Effect.sync(() => ({ ...calls })),
      });
      const every: Partial<Record<SitePlatform, SiteAdapter>> = registered
        ? { wordpress: adapter, wordpressCom: adapter, devto: adapter, hashnode: adapter }
        : {};
      return Context.make(FakeSite, controls).pipe(Context.add(SiteAdapters, { of: (platform) => every[platform] }));
    }),
  );
