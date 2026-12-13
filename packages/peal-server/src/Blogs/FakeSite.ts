import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { assetsShown, type Content } from "peal-domain-blogs/Article/Content";
import type { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import type { Absent, Live, Unknown } from "peal-domain-blogs/Send/Call";
import { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { type FakeStateStore, fakeStateOnPostgres, memoryFakeState } from "../SharedFakeState.ts";
import { articleHtml } from "./ArticleHtml.ts";
import { articleMarkdown } from "./ArticleMarkdown.ts";
import {
  type Refusal,
  type SiteAdapter,
  type SiteCall,
  type SiteChange,
  SiteAdapters,
  type TakenFiles,
} from "./SiteAdapters.ts";

/**
 * How the fake site answers the next calls, whatever they are: it takes
 * them (`answer`), refuses them as sent (`refuse`), is down (`unavailable`),
 * or takes them and its answer never comes back (`lose`): the post is
 * made, changed or taken off, and the server cannot know.
 */
export const FakeSiteMode = Schema.Literals(["answer", "refuse", "unavailable", "lose"]);
export type FakeSiteMode = typeof FakeSiteMode.Type;

/** A post the fake site holds: what it was sent, in the format its platform takes, and what became of it. */
export const FakeSitePost = Schema.Struct({
  platformPostId: Schema.String,
  socialAccountId: Schema.String,
  /** The key of the call that made it; null for one planted, made by someone else. */
  idempotencyKey: Schema.NullOr(Schema.String),
  title: Schema.String,
  /** The body as the site took it: HTML, or Markdown for DEV and Hashnode. */
  body: Schema.String,
  status: Schema.String,
  madeAt: Schema.DateTimeUtc,
  removed: Schema.Boolean,
  updates: Schema.Int,
});
export type FakeSitePost = typeof FakeSitePost.Type;

/** How many calls of each kind reached it, taken or not, and how many files it took. */
export const FakeSiteCalls = Schema.Struct({
  publish: Schema.Int,
  resume: Schema.Int,
  find: Schema.Int,
  unpublish: Schema.Int,
  update: Schema.Int,
  uploads: Schema.Int,
});
export type FakeSiteCalls = typeof FakeSiteCalls.Type;

/** Everything the fake site holds: its mode, how many posts it made, its posts and its counts. */
export const FakeSiteState = Schema.Struct({
  mode: FakeSiteMode,
  made: Schema.Int,
  posts: Schema.Array(FakeSitePost),
  calls: FakeSiteCalls,
});
export type FakeSiteState = typeof FakeSiteState.Type;

/** The fake site as it starts. */
export const emptyFakeSite: FakeSiteState = {
  mode: "answer",
  made: 0,
  posts: [],
  calls: { publish: 0, resume: 0, find: 0, unpublish: 0, update: 0, uploads: 0 },
};

/** Where the fake site keeps its state: this process's memory, or a row every process shares. */
export type FakeSiteStore = FakeStateStore<FakeSiteState>;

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

const formatters: Readonly<
  Record<SitePlatform, (content: Content, images: ReadonlyMap<MediaAssetId, string>) => string>
> = {
  wordpress: (content, images) => articleHtml(content.body, images),
  wordpressCom: (content, images) => articleHtml(content.body, images),
  devto: (content, images) => articleMarkdown(content.body, images, "forem"),
  hashnode: (content, images) => articleMarkdown(content.body, images, "commonmark"),
};

const formatOf = (
  platform: SitePlatform,
  content: Content,
  images: ReadonlyMap<MediaAssetId, string>,
) => formatters[platform](content, images);

/** One more call of `kind` counted. */
const counted = (kind: keyof FakeSiteCalls) => (state: FakeSiteState) =>
  [state.mode, { ...state, calls: { ...state.calls, [kind]: state.calls[kind] + 1 } }] as const;

const refusalOf = (mode: FakeSiteMode): Option.Option<Refusal> => {
  if (mode === "refuse") return Option.some(BadRequest.make({ code: "fakeRefused" }));
  if (mode === "unavailable") return Option.some(PlatformUnavailable.make({ code: "fakeDown" }));
  return Option.none();
};

/** One post's change, where it exists; the post as it was before, if any. */
const replace =
  (platformPostId: string, change: (post: FakeSitePost) => FakeSitePost) =>
  (state: FakeSiteState): readonly [FakeSitePost | undefined, FakeSiteState] => {
    const at = state.posts.findIndex((post) => post.platformPostId === platformPostId);
    const post = state.posts[at];
    return post === undefined
      ? [undefined, state]
      : [post, { ...state, posts: state.posts.with(at, change(post)) }];
  };

/** A post made now, under the next id. */
const make =
  (post: Omit<FakeSitePost, "platformPostId" | "removed" | "updates">) =>
  (state: FakeSiteState): readonly [FakeSitePost, FakeSiteState] => {
    const made: FakeSitePost = {
      ...post,
      platformPostId: `site-post-${state.made + 1}`,
      removed: false,
      updates: 0,
    };
    return [made, { ...state, made: state.made + 1, posts: [...state.posts, made] }];
  };

const live = (post: FakeSitePost, found: boolean): Live => ({
  _tag: "Live",
  platformPostId: post.platformPostId,
  permalink: `https://fake.invalid/${post.platformPostId}`,
  found,
});

const search = (posts: ReadonlyArray<FakeSitePost>, call: SiteCall, from: DateTime.Utc) =>
  posts.filter(
    (post) =>
      post.socialAccountId === call.socialAccountId &&
      !post.removed &&
      post.title === call.content.title &&
      DateTime.toEpochMillis(post.madeAt) >= DateTime.toEpochMillis(from),
  );

/**
 * Websites over a store of their state, for tests and the local entry
 * (in memory) and a developer's stage (shared on Postgres): one adapter
 * for the four site platforms, registered only when `registered`, and
 * otherwise kept out of the registry, which then has no adapter at all:
 * never a real site. It writes each body with the server's own writers,
 * takes each file once per social account (`files`), and searches by
 * title, as the real adapters did, so a resumed call finds the post it
 * made, and a planted one with the same title makes the search find
 * several.
 */
export const fakeSiteOver = <E, R>(
  registered: boolean,
  makeStore: Effect.Effect<FakeSiteStore, E, R>,
) =>
  Layer.effectContext(
    Effect.map(makeStore, (store) => {
      const read = <A>(pick: (state: FakeSiteState) => A) =>
        store.update((state) => [pick(state), state] as const);
      // The call counted, then refused when the site refuses or is down.
      const reached = (kind: keyof FakeSiteCalls) =>
        store
          .update(counted(kind))
          .pipe(
            Effect.flatMap((mode) =>
              Option.match(refusalOf(mode), { onNone: () => Effect.void, onSome: Effect.fail }),
            ),
          );
      // The change was made; the answer is lost on the way back.
      const answered = read((state) => state.mode).pipe(
        Effect.flatMap((mode) =>
          mode === "lose" ? Effect.die(new Error("the fake site's answer was lost")) : Effect.void,
        ),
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
            const uploads = yield* store.update((state) => {
              const next = state.calls.uploads + 1;
              return [next, { ...state, calls: { ...state.calls, uploads: next } }] as const;
            });
            const url = `https://${platform}.fake.invalid/media/${assetId}`;
            yield* files.put(assetId, { siteMediaId: `media-${uploads}`, url });
            images.set(assetId, url);
          }

          return images;
        });

      const adapter: SiteAdapter = {
        publish: (call) =>
          Effect.gen(function* () {
            yield* reached("publish");
            const images = yield* upload(call.platform, call.content, call.files);
            const madeAt = yield* DateTime.now;
            const post = yield* store.update(
              make({
                socialAccountId: call.socialAccountId,
                idempotencyKey: call.idempotencyKey,
                title: call.content.title,
                body: formatOf(call.platform, call.content, images),
                status: call.content.siteStatus,
                madeAt,
              }),
            );
            yield* answered;

            return live(post, false);
          }),
        resume: (call) =>
          Effect.gen(function* () {
            yield* reached("resume");
            const found = yield* read((state) => search(state.posts, call, call.startedAt));

            const [only] = found;
            if (found.length === 1 && only !== undefined) return live(only, true);
            return {
              _tag: "Unknown",
              reason: found.length > 1 ? "severalOnSite" : "interrupted",
            } satisfies Unknown;
          }),
        find: (call) =>
          Effect.gen(function* () {
            yield* reached("find");
            const found = yield* read((state) => search(state.posts, call, call.since));

            const [only] = found;
            if (found.length === 0) return { _tag: "Absent" } satisfies Absent;
            if (found.length === 1 && only !== undefined) return live(only, true);
            return { _tag: "Unknown", reason: "severalOnSite" } satisfies Unknown;
          }),
        unpublish: (call: SiteChange) =>
          Effect.gen(function* () {
            yield* reached("unpublish");
            // A post gone already is done.
            yield* store.update(
              replace(call.platformPostId, (post) => ({ ...post, removed: true })),
            );
            yield* answered;
          }),
        update: (call: SiteChange) =>
          Effect.gen(function* () {
            yield* reached("update");
            const content = call.content;
            if (content === null) return yield* BadRequest.make({ code: "noPendingUpdate" });
            const images = yield* upload(call.platform, content, call.files);
            const body = formatOf(call.platform, content, images);
            const post = yield* store.update(
              replace(call.platformPostId, (post) => ({
                ...post,
                title: content.title,
                body,
                updates: post.updates + 1,
              })),
            );
            if (post === undefined) return yield* BadRequest.make({ code: "postNotFound" });
            yield* answered;
          }),
      };

      const controls = FakeSite.of({
        set: (mode) => store.update((state) => [undefined, { ...state, mode }] as const),
        plant: (socialAccountId, title) =>
          Effect.flatMap(DateTime.now, (madeAt) =>
            store.update(
              make({
                socialAccountId,
                idempotencyKey: null,
                title,
                body: "<p>Made by someone else.</p>",
                status: "publish",
                madeAt,
              }),
            ),
          ).pipe(Effect.map((post) => post.platformPostId)),
        posts: read((state) => state.posts),
        calls: read((state) => state.calls),
      });
      const every: Partial<Record<SitePlatform, SiteAdapter>> = registered
        ? { wordpress: adapter, wordpressCom: adapter, devto: adapter, hashnode: adapter }
        : {};
      return Context.make(FakeSite, controls).pipe(
        Context.add(SiteAdapters, { of: (platform) => every[platform] }),
      );
    }),
  );

/** The fake site in this process's memory, fresh each time the Layer is built. */
export const fakeSite = (registered: boolean) =>
  fakeSiteOver(
    registered,
    Effect.sync(() => memoryFakeState(emptyFakeSite)),
  );

/**
 * The fake site's state shared by every process of a developer's stage
 * (`SharedFakeState.ts`): the runners' sagas publish, the Api's test route
 * reads what the site holds.
 */
export const fakeSiteOnPostgres = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  fakeStateOnPostgres(url, "site", FakeSiteState, emptyFakeSite);
