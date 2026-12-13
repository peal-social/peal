import { hostname } from "node:os";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { type Login, Platform } from "peal-domain-social-accounts/Platform";
import type { CallRefusal, ExternalPost, Outcome, PlatformAdapter } from "../Platforms/Adapter.ts";
import { ContentRefused } from "../Platforms/Refusal/ContentRefused.ts";
import { Unavailable } from "../Platforms/Refusal/Unavailable.ts";
import { PlatformAdapters } from "../Platforms/Registry.ts";
import { requiredScopesOf } from "../Platforms/RequiredScopes.ts";
import type { Looks } from "../Publishing/LookupsLive.ts";
import { type FakeStateStore, memoryFakeState } from "../SharedFakeState.ts";

/**
 * How the fake platform answers the next calls, whatever they are
 * (publish, delete, edit, follow-up): it takes them (`answer`), refuses
 * them (`refuse`: as sent; `unavailable`: it is down), takes them after a
 * wait (`late`), or takes them and its answer never comes back (`lose`):
 * the change is made, and the server cannot know.
 */
export const FakeMode = Schema.Union([
  Schema.TaggedStruct("answer", {}),
  Schema.TaggedStruct("refuse", {}),
  Schema.TaggedStruct("unavailable", {}),
  Schema.TaggedStruct("late", { millis: Schema.Int }),
  Schema.TaggedStruct("lose", {}),
]);
export type FakeMode = typeof FakeMode.Type;

/** A post the fake platform holds: what it was sent, under the call's key, and what became of it. */
export const FakePost = Schema.Struct({
  platformPostId: Schema.String,
  socialAccountId: Schema.String,
  idempotencyKey: Schema.String,
  kind: Schema.Literals(["post", "comment", "repost"]),
  text: Schema.String,
  /** The ids of the files it shows. */
  media: Schema.Array(Schema.String),
  /** Under which post a comment, a repost or a thread's next part is. */
  replyTo: Schema.NullOr(Schema.String),
  removed: Schema.Boolean,
  /** How many times its text was changed: an edit to the same text changes nothing. */
  edits: Schema.Int,
  pinned: Schema.optionalKey(Schema.Boolean),
  commentsEnabled: Schema.optionalKey(Schema.Boolean),
});
export type FakePost = typeof FakePost.Type;

/** How many calls of each kind reached it, taken or not. */
export const FakeCalls = Schema.Struct({
  publish: Schema.Int,
  remove: Schema.Int,
  edit: Schema.Int,
  reply: Schema.Int,
});
export type FakeCalls = typeof FakeCalls.Type;

/**
 * One call the fake platform took: when it reached it, when it
 * answered, and the process that made it, so a test sees whether two calls
 * for one account overlapped, and on which of a cluster's runners.
 */
export const FakeInterval = Schema.Struct({
  kind: Schema.Literals(["publish", "remove", "edit", "reply"]),
  socialAccountId: Schema.String,
  host: Schema.String,
  startedAt: Schema.Finite,
  /** Null while the call runs, and for good when its process stopped mid-call. */
  endedAt: Schema.NullOr(Schema.Finite),
});
export type FakeInterval = typeof FakeInterval.Type;

/** Everything the fake platform holds: its mode, its counts, its posts and its calls' intervals. */
export const FakeState = Schema.Struct({
  mode: FakeMode,
  calls: FakeCalls,
  posts: Schema.Array(FakePost),
  intervals: Schema.Array(FakeInterval),
});
export type FakeState = typeof FakeState.Type;

/** The fake platform's state as it starts. */
export const emptyFakeState: FakeState = {
  mode: { _tag: "answer" },
  calls: { publish: 0, remove: 0, edit: 0, reply: 0 },
  posts: [],
  intervals: [],
};

/** Where the fake platform keeps its state: this process's memory, or a row every process shares (`FakeStoreOnPostgres.ts`). */
export type FakeStore = FakeStateStore<FakeState>;

/** The state in this process's memory. */
export const memoryFakeStore = (): FakeStore => memoryFakeState(emptyFakeState);

/** The fake platform's controls and what it holds. */
export class FakePlatform extends Context.Service<
  FakePlatform,
  {
    readonly set: (mode: FakeMode) => Effect.Effect<void>;
    /** Every post it took, in order: a post sent twice shows twice. */
    readonly posts: Effect.Effect<ReadonlyArray<FakePost>>;
    /** How many publish calls reached it, taken or not. */
    readonly calls: Effect.Effect<number>;
    /** How many calls of each kind reached it. */
    readonly callsByKind: Effect.Effect<FakeCalls>;
    /** When each call reached it and when it answered (null until then), and from which process. */
    readonly intervals: Effect.Effect<ReadonlyArray<FakeInterval>>;
  }
>()("Peal/SocialAccounts/FakePlatform") {}

const wait = (millis: number) => Effect.sleep(`${millis} millis` as Duration.Input);

/** A change that only reads. */
const reading =
  <A>(pick: (state: FakeState) => A) =>
  (state: FakeState) =>
    [pick(state), state] as const;

/** One post's change, where the post exists and `change` answers one. */
const changePost =
  (platformPostId: string, change: (post: FakePost) => FakePost | undefined) =>
  (state: FakeState): FakeState => {
    const index = state.posts.findIndex((post) => post.platformPostId === platformPostId);
    const post = state.posts[index];
    const changed = post === undefined ? undefined : change(post);
    return changed === undefined ? state : { ...state, posts: state.posts.with(index, changed) };
  };

/** A post taken: kept under the next id. */
const take =
  (post: Omit<FakePost, "platformPostId" | "removed" | "edits">) =>
  (state: FakeState): readonly [FakePost, FakeState] => {
    const made: FakePost = {
      ...post,
      platformPostId: `fake-${state.posts.length + 1}`,
      removed: false,
      edits: 0,
    };
    return [made, { ...state, posts: [...state.posts, made] }];
  };

const live = (post: FakePost): Outcome => ({
  _tag: "Live",
  platformPostId: post.platformPostId,
  permalink: `https://fake.invalid/${post.platformPostId}`,
});

const lost: Outcome = { _tag: "Unknown", reason: "noResponse" };

const lostAfterChange = () => Effect.die(new Error("the fake platform's answer was lost"));

/**
 * A platform in memory, on the adapter contract, for tests and the local
 * entry, registered for every platform when `registered`, and otherwise
 * kept out of the registry, which then has no adapter at all: never a real
 * one. It keeps each post under the call's idempotency key, as a platform
 * that keeps one would, so `resume` finds a post it took and answers
 * unknown for one it never saw. A lost answer on a delete or an edit is a
 * defect after the change was made, as a connection cut after the
 * platform acted. Its sign-in takes any identifier as the account's id.
 */
export const fakePlatform = (registered: boolean) =>
  fakePlatformOver(registered, Effect.sync(memoryFakeStore));

/** The fake platform over a store of its state (`FakeStore`). */
export const fakePlatformOver = <E, R>(
  registered: boolean,
  makeStore: Effect.Effect<FakeStore, E, R>,
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const store = yield* makeStore;

      const host = hostname();
      /**
       * One call of `kind`: counted, then run as the mode says (`act`
       * changes the state as one step); `onLost` is what a lost answer
       * leaves the caller with. Its interval is kept from the start.
       */
      const call = <A>(
        kind: keyof FakeCalls,
        socialAccountId: string,
        act: (state: FakeState) => readonly [A, FakeState],
        onLost: (made: A) => Effect.Effect<A, CallRefusal>,
      ): Effect.Effect<A, CallRefusal> =>
        Effect.gen(function* () {
          const startedAt = yield* Clock.currentTimeMillis;
          // Kept from the start, so a call cut off (its process stopped) shows unended.
          const [mode, index] = yield* store.update((state) => [
            [state.mode, state.intervals.length] as const,
            {
              ...state,
              calls: { ...state.calls, [kind]: state.calls[kind] + 1 },
              intervals: [
                ...state.intervals,
                { kind, socialAccountId, host, startedAt, endedAt: null },
              ],
            },
          ]);
          const answer = Effect.gen(function* () {
            const made = yield* store.update(act);
            const endedAt = yield* Clock.currentTimeMillis;
            yield* store.update((state) => {
              const interval = state.intervals[index];
              return [
                undefined,
                interval === undefined
                  ? state
                  : { ...state, intervals: state.intervals.with(index, { ...interval, endedAt }) },
              ];
            });

            return made;
          });
          return yield* Match.valueTags(mode, {
            refuse: () => Effect.fail(ContentRefused.make({ code: "fakeRefused" })),
            unavailable: () => Effect.fail(Unavailable.make({ code: "fakeDown" })),
            late: ({ millis }) => wait(millis).pipe(Effect.andThen(answer)),
            lose: () => store.update(act).pipe(Effect.flatMap(onLost)),
            answer: () => answer,
          });
        });
      const byKey = (idempotencyKey: string) =>
        store.update(
          reading((state) => {
            const found = state.posts.find((post) => post.idempotencyKey === idempotencyKey);
            return found === undefined ? lost : live(found);
          }),
        );
      const fakeLogins: Partial<Record<Platform, ReadonlyArray<Login>>> = {
        instagram: ["instagramLogin", "facebookLogin", "unifiedLogin"],
        linkedin: ["linkedinProfile", "linkedinPage"],
      };
      const adapterFor = (platform: Platform): PlatformAdapter & Looks => ({
        platform,
        lookup: (_grant, ask) =>
          Match.value(ask).pipe(
            Match.tags({
              YouTubePlaylists: () =>
                Effect.succeed({ _tag: "YouTubePlaylists" as const, playlists: [], cursor: null }),
              YouTubeCaptions: (a) =>
                Effect.succeed({
                  _tag: "YouTubeCaptions" as const,
                  captions: [
                    {
                      id: `caption-${a.videoId}-en`,
                      language: "en",
                      name: "English (synthetic)",
                      trackKind: "standard" as const,
                      status: "serving" as const,
                    },
                  ],
                }),
              PinterestBoards: () =>
                Effect.succeed({ _tag: "PinterestBoards" as const, boards: [], cursor: null }),
            }),
            Match.orElse(() => Effect.undefined),
          ),
        ...(platform === "youtube"
          ? {
              createPlaylist: (_grant, input) =>
                Effect.succeed({
                  id: `fake-playlist-${input.title.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}`,
                  title: input.title,
                  privacy: input.privacy,
                }),
            }
          : {}),
        ...(platform === "pinterest"
          ? {
              createBoard: (_grant, input) =>
                Effect.succeed({
                  id: "1234567890",
                  name: input.name,
                  privacy: input.privacy,
                }),
            }
          : {}),
        capabilities: {
          server: false,
          threads: true,
          maxMedia: 20,
          lookUp: true,
          // The ways in the real adapters offer, so a form's choice can be tried against the fake.
          ...(fakeLogins[platform] === undefined ? {} : { logins: fakeLogins[platform] }),
        },
        signIn: {
          _tag: "Secret",
          connect: ({ identifier }) =>
            Effect.succeed({
              platformAccountId: identifier,
              handle: `@${identifier}`,
              displayName: null,
              avatarUrl: null,
              secret: { accessToken: `synthetic-fake-token-${identifier}`, refreshToken: null },
              lifetime: { _tag: "Lasting" },
              scopes: [...requiredScopesOf(platform, null)],
            }),
        },
        renew: ({ secret }) =>
          Effect.succeed({
            secret: { ...secret, accessToken: `${secret.accessToken}-renewed` },
            lifetime: { _tag: "Lasting" },
            scopes: [...requiredScopesOf(platform, null)],
          }),
        publish: (request) =>
          call<Outcome>(
            "publish",
            request.grant.socialAccountId,
            (state) => {
              const [made, next] = take({
                socialAccountId: request.grant.socialAccountId,
                idempotencyKey: request.idempotencyKey,
                kind: "post",
                text: request.text,
                media: request.media.map((file) => file.assetId),
                replyTo: request.replyTo?.parent ?? null,
              })(state);
              return [live(made), next];
            },
            () => Effect.succeed(lost),
          ),
        resume: (request) => byKey(request.idempotencyKey),
        remove: (request) =>
          call<{ readonly alreadyGone: boolean }>(
            "remove",
            request.grant.socialAccountId,
            (state) => {
              const post = state.posts.find(
                (each) => each.platformPostId === request.platformPostId,
              );
              if (post === undefined || post.removed)
                return [{ alreadyGone: true }, state] as const;
              return [
                { alreadyGone: false },
                changePost(request.platformPostId, (each) => ({ ...each, removed: true }))(state),
              ] as const;
            },
            lostAfterChange,
          ),
        edit: (request) =>
          call(
            "edit",
            request.grant.socialAccountId,
            (state) =>
              [
                undefined,
                changePost(request.platformPostId, (post) =>
                  post.removed || post.text === request.text
                    ? undefined
                    : { ...post, text: request.text, edits: post.edits + 1 },
                )(state),
              ] as const,
            lostAfterChange,
          ),
        pin: (request) =>
          call(
            "edit",
            request.grant.socialAccountId,
            (state) =>
              [
                undefined,
                changePost(request.platformPostId, (post) =>
                  post.removed ? undefined : { ...post, pinned: true },
                )(state),
              ] as const,
            lostAfterChange,
          ),
        unpin: (request) =>
          call(
            "edit",
            request.grant.socialAccountId,
            (state) =>
              [
                undefined,
                changePost(request.platformPostId, (post) =>
                  post.removed ? undefined : { ...post, pinned: false },
                )(state),
              ] as const,
            lostAfterChange,
          ),
        setCommentsEnabled: (request) =>
          call(
            "edit",
            request.grant.socialAccountId,
            (state) =>
              [
                undefined,
                changePost(request.platformPostId, (post) =>
                  post.removed ? undefined : { ...post, commentsEnabled: request.enabled },
                )(state),
              ] as const,
            lostAfterChange,
          ),
        updateMetadata: (request) =>
          call(
            "edit",
            request.grant.socialAccountId,
            (state) =>
              [
                undefined,
                changePost(request.platformPostId, (post) =>
                  post.removed ? undefined : { ...post, edits: post.edits + 1 },
                )(state),
              ] as const,
            lostAfterChange,
          ),
        reply: (request) =>
          call<Outcome>(
            "reply",
            request.grant.socialAccountId,
            (state) => {
              const [made, next] = take({
                socialAccountId: request.grant.socialAccountId,
                idempotencyKey: request.idempotencyKey,
                kind: request.kind,
                text: request.text ?? "",
                media: [],
                replyTo: request.platformPostId,
              })(state);
              return [live(made), next];
            },
            () => Effect.succeed(lost),
          ),
        findReply: (request) => byKey(request.idempotencyKey),
        listPosts: (grant, query) =>
          store.update(
            reading((state) => {
              const all = state.posts
                .filter(
                  (post) =>
                    post.socialAccountId === grant.socialAccountId &&
                    post.kind === "post" &&
                    !post.removed,
                )
                .toReversed();
              const offset =
                query.cursor === null ? 0 : Math.max(0, Number.parseInt(query.cursor, 10) || 0);
              const page = all.slice(offset, offset + query.limit);
              const items: ReadonlyArray<ExternalPost> = page.map((post) => {
                let mediaType: ExternalPost["mediaType"] = "text";
                if (post.media.length > 1) mediaType = "carousel";
                else if (post.media.length === 1) mediaType = "image";
                return {
                  platformPostId: post.platformPostId,
                  permalink: `https://fake.invalid/${post.platformPostId}`,
                  text: post.text,
                  publishedAt: null,
                  mediaType,
                  likes: 0,
                  comments: 0,
                  shares: 0,
                };
              });
              const nextOffset = offset + page.length;
              return {
                items,
                nextCursor: nextOffset < all.length ? String(nextOffset) : null,
              };
            }),
          ),
      });
      const every = Platform.literals.map(adapterFor);
      return Context.make(FakePlatform, {
        set: (mode) => store.update((state) => [undefined, { ...state, mode }]),
        posts: store.update(reading((state) => state.posts)),
        calls: store.update(reading((state) => state.calls.publish)),
        callsByKind: store.update(reading((state) => state.calls)),
        intervals: store.update(reading((state) => state.intervals)),
      }).pipe(
        Context.add(PlatformAdapters, {
          of: (platform) =>
            registered ? every.find((adapter) => adapter.platform === platform) : undefined,
          platforms: registered ? Platform.literals : [],
        }),
      );
    }),
  );
