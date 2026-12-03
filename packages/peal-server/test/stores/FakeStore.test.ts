import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FakeSite, fakeSiteOnPostgres, fakeSiteOver } from "../../src/Blogs/FakeSite.ts";
import { type SiteCall, SiteAdapters, type TakenFiles } from "../../src/Blogs/SiteAdapters.ts";
import type { SiteFile } from "../../src/Blogs/SiteFiles.ts";
import {
  FakeInbox,
  fakeInboxOnPostgres,
  fakeInboxOver,
  plantComments,
} from "../../src/Inbox/FakeInbox.ts";
import { makesPosts, type PublishCall } from "../../src/Platforms/Adapter.ts";
import { PlatformAdapters } from "../../src/Platforms/Registry.ts";
import { FakePlatform, fakePlatformOver } from "../../src/SocialAccounts/FakePlatform.ts";
import { fakeStoreOnPostgres } from "../../src/SocialAccounts/FakeStoreOnPostgres.ts";
import { databaseMissing, databaseUrl, unique, url } from "./support.ts";

// A developer's stage runs the Api and two runners: the test routes set the
// fake platform's mode on the Api, the runners make the calls. Two builds
// over the one row stand for two processes.

const process = () => Layer.build(fakePlatformOver(true, fakeStoreOnPostgres(url)));

/** A process's adapter for a platform: the fake registers one for each. */
const adapterOf = (built: Context.Context<PlatformAdapters>, platform: "mastodon" | "bluesky") =>
  Effect.fromNullishOr(Context.get(built, PlatformAdapters).of(platform)).pipe(
    Effect.filterOrFail(makesPosts),
    Effect.orDie,
  );

const publishCall = (socialAccountId: string, key: string): PublishCall => ({
  grant: {
    socialAccountId: SocialAccountId.make(socialAccountId),
    secret: { accessToken: "synthetic-token", refreshToken: null },
  },
  workspaceId: WorkspaceId.make("ws-fake-store"),
  text: "A synthetic post",
  media: [],
  replyTo: null,
  poll: null,
  options: null,
  idempotencyKey: key,
  startedAt: DateTime.makeUnsafe(0),
});

describe.skipIf(databaseUrl === "")(
  `the fake platform shared on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    it.live("is one platform for every process: the mode one sets, the calls another makes", () =>
      Effect.gen(function* () {
        const api = yield* process();
        const runner = yield* process();
        const account = `acc-${unique()}`;
        const before = yield* Context.get(api, FakePlatform).callsByKind;
        yield* Context.get(api, FakePlatform).set({ _tag: "late", millis: 50 });
        const outcome = yield* (yield* adapterOf(runner, "mastodon")).publish(
          publishCall(account, `key-${account}`),
        );
        assert.strictEqual(outcome._tag, "Live");
        const after = yield* Context.get(api, FakePlatform).callsByKind;
        assert.strictEqual(after.publish, before.publish + 1);
        const posts = (yield* Context.get(api, FakePlatform).posts).filter(
          (post) => post.socialAccountId === account,
        );
        assert.strictEqual(posts.length, 1);
        const [interval] = (yield* Context.get(api, FakePlatform).intervals).filter(
          (each) => each.socialAccountId === account,
        );
        assert.isAtLeast(
          (interval?.endedAt ?? 0) - (interval?.startedAt ?? Number.POSITIVE_INFINITY),
          50,
        );
        // What another process sent is found by its key.
        const resumed = yield* (yield* adapterOf(api, "mastodon")).resume(
          publishCall(account, `key-${account}`),
        );
        assert.strictEqual(resumed._tag, "Live");
        yield* Context.get(runner, FakePlatform).set({ _tag: "answer" });
      }).pipe(Effect.scoped),
    );

    it.live("counts every call once when processes call at once", () =>
      Effect.gen(function* () {
        const [first, second] = [yield* process(), yield* process()];
        const account = `acc-${unique()}`;
        const before = (yield* Context.get(first, FakePlatform).posts).length;
        yield* Effect.forEach(
          Array.from({ length: 10 }, (_, index) => index),
          (index) =>
            Effect.flatMap(adapterOf(index % 2 === 0 ? first : second, "bluesky"), (adapter) =>
              adapter.publish(publishCall(account, `key-${account}-${index}`)),
            ),
          { concurrency: "unbounded" },
        );
        const posts = yield* Context.get(second, FakePlatform).posts;
        assert.strictEqual(posts.length, before + 10);
        assert.strictEqual(new Set(posts.map((post) => post.platformPostId)).size, posts.length);
      }).pipe(Effect.scoped),
    );
  },
);

// The fake inbox and the fake site, shared the same way: the Api's test
// route plants a comment and reads what was sent, or reads the site, while
// a runner's sweep reads and its saga replies or publishes.

const inboxProcess = () =>
  url.pipe(
    fakeInboxOnPostgres,
    fakeInboxOver,
    Layer.build,
    Effect.map((built) => Context.get(built, FakeInbox)),
  );

const siteProcess = () =>
  Layer.build(fakeSiteOver(true, fakeSiteOnPostgres(url))).pipe(
    Effect.map((built) => ({
      site: Context.get(built, FakeSite),
      adapter: Context.get(built, SiteAdapters).of("wordpress"),
    })),
  );

const granted = { secret: { accessToken: "synthetic-token", refreshToken: null } };

/** The files a site took, kept by the test. */
const takenFiles = (): TakenFiles => {
  const files = new Map<string, SiteFile>();
  return {
    get: (assetId) => Effect.sync(() => Option.fromNullishOr(files.get(assetId))),
    put: (assetId, file) => Effect.sync(() => void files.set(assetId, file)),
  };
};

const siteCall = (socialAccountId: string, title: string, key: string): SiteCall => ({
  socialAccountId: SocialAccountId.make(socialAccountId),
  workspaceId: WorkspaceId.make("ws-fake-store"),
  platform: "wordpress",
  secret: granted.secret,
  files: takenFiles(),
  articleId: ArticleId.make(`article-${key}`),
  content: {
    title,
    body: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "A synthetic body." }] }],
    },
    excerpt: null,
    tags: [],
    categories: [],
    coverId: null,
    siteStatus: "publish",
  },
  idempotencyKey: key,
  startedAt: DateTime.makeUnsafe(0),
  since: DateTime.makeUnsafe(0),
  scheduledAt: null,
});

describe.skipIf(databaseUrl === "")(
  `the fake inbox and the fake site shared on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    it.live(
      "a comment one process plants is read and answered once by another, and the first sees the answer",
      () =>
        Effect.gen(function* () {
          const api = yield* inboxProcess();
          const runner = yield* inboxProcess();
          const post = `status-${unique()}`;
          const writtenAt = yield* DateTime.now;
          yield* api.change(
            plantComments(post, [
              {
                platformCommentId: `c-${post}`,
                parentId: null,
                author: null,
                fromSocialAccount: false,
                text: "A synthetic question",
                permalink: null,
                writtenAt,
              },
            ]),
          );
          const read = yield* runner.adapter.comments.read({ ...granted, platformPostId: post });
          assert.strictEqual(read._tag, "Read");
          const [comment] = read._tag === "Read" ? read.comments : [];
          assert.strictEqual(comment?.text, "A synthetic question");
          // The instant comes back as it went in.
          assert.strictEqual(
            comment === undefined ? null : DateTime.toEpochMillis(comment.writtenAt),
            DateTime.toEpochMillis(writtenAt),
          );
          const key = `reply-${post}`;
          const call = {
            ...granted,
            platformCommentId: `c-${post}`,
            idempotencyKey: key,
            text: "A synthetic answer",
            startedAt: writtenAt,
          };
          const sent = yield* runner.adapter.comments.reply(call);
          assert.strictEqual(sent._tag, "Sent");
          // The Api finds the reply under its key, and under the comment.
          assert.strictEqual((yield* api.state).sent.filter((each) => each.key === key).length, 1);
          assert.strictEqual((yield* api.adapter.comments.findReply(call))._tag, "Sent");
          const again = yield* api.adapter.comments.read({ ...granted, platformPostId: post });
          assert.deepStrictEqual(
            again._tag === "Read" ? again.comments.map((each) => each.parentId) : [],
            [null, `c-${post}`],
          );
        }).pipe(Effect.scoped),
    );

    it.live("counts every reply once when processes send at once", () =>
      Effect.gen(function* () {
        const [first, second] = [yield* inboxProcess(), yield* inboxProcess()];
        const run = unique();
        yield* Effect.forEach(
          Array.from({ length: 10 }, (_, index) => index),
          (index) =>
            (index % 2 === 0 ? first : second).adapter.comments.reply({
              ...granted,
              platformCommentId: `c-${run}`,
              idempotencyKey: `reply-${run}-${index}`,
              text: "A synthetic answer",
              startedAt: DateTime.makeUnsafe(0),
            }),
          { concurrency: "unbounded" },
        );
        const mine = (yield* second.state).sent.filter((each) =>
          each.key.startsWith(`reply-${run}-`),
        );
        assert.strictEqual(mine.length, 10);
      }).pipe(Effect.scoped),
    );

    it.live(
      "an article one process publishes is held once by the site another reads, and found again",
      () =>
        Effect.gen(function* () {
          const api = yield* siteProcess();
          const runner = yield* siteProcess();
          const account = `site-${unique()}`;
          const title = `A synthetic article ${account}`;
          assert.isDefined(runner.adapter);
          if (runner.adapter === undefined) return;
          const before = (yield* api.site.calls).publish;
          const live = yield* runner.adapter.publish(siteCall(account, title, `key-${account}`));
          assert.strictEqual(live._tag, "Live");
          if (live._tag !== "Live") return;
          const posts = (yield* api.site.posts).filter((each) => each.socialAccountId === account);
          assert.deepStrictEqual(
            posts.map((each) => each.title),
            [title],
          );
          assert.isAtLeast((yield* api.site.calls).publish, before + 1);
          // A resumed call on the Api finds the post the runner made.
          assert.isDefined(api.adapter);
          if (api.adapter === undefined) return;
          const resumed = yield* api.adapter.resume(siteCall(account, title, `key-${account}`));
          assert.deepStrictEqual(resumed, { ...live, found: true });
        }).pipe(Effect.scoped),
    );
  },
);
