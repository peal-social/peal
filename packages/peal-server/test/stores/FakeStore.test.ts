import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FakeInbox, fakeInboxOnPostgres, fakeInboxOver } from "../../src/Inbox/FakeInbox.ts";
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

// The fake inbox, shared the same way: the Api's test route reads what was
// sent while a runner's saga replies.

const inboxProcess = () =>
  url.pipe(
    fakeInboxOnPostgres,
    fakeInboxOver,
    Layer.build,
    Effect.map((built) => Context.get(built, FakeInbox)),
  );

const granted = { secret: { accessToken: "synthetic-token", refreshToken: null } };

describe.skipIf(databaseUrl === "")(
  `the fake inbox shared on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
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
  },
);
