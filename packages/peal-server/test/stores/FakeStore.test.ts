import { assert, describe, it } from "@effect/vitest";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PublishCall } from "../../src/Platforms/Adapter.ts";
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
  Effect.fromNullishOr(Context.get(built, PlatformAdapters).of(platform)).pipe(Effect.orDie);

const publishCall = (socialAccountId: string, key: string): PublishCall => ({
  grant: { socialAccountId: SocialAccountId.make(socialAccountId), secret: { accessToken: "synthetic-token", refreshToken: null } },
  workspaceId: WorkspaceId.make("ws-fake-store"),
  text: "A synthetic post",
  media: [],
  replyTo: null,
  poll: null,
  options: null,
  idempotencyKey: key,
  startedAt: DateTime.makeUnsafe(0),
});

describe.skipIf(databaseUrl === "")(`the fake platform shared on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`, () => {
  it.live("is one platform for every process: the mode one sets, the calls another makes", () =>
    Effect.gen(function* () {
      const api = yield* process();
      const runner = yield* process();
      const account = `acc-${unique()}`;
      const before = yield* Context.get(api, FakePlatform).callsByKind;
      yield* Context.get(api, FakePlatform).set({ _tag: "late", millis: 50 });
      const outcome = yield* (yield* adapterOf(runner, "mastodon")).publish(publishCall(account, `key-${account}`));
      assert.strictEqual(outcome._tag, "Live");
      const after = yield* Context.get(api, FakePlatform).callsByKind;
      assert.strictEqual(after.publish, before.publish + 1);
      const posts = (yield* Context.get(api, FakePlatform).posts).filter((post) => post.socialAccountId === account);
      assert.strictEqual(posts.length, 1);
      const [interval] = (yield* Context.get(api, FakePlatform).intervals).filter((each) => each.socialAccountId === account);
      assert.isAtLeast((interval?.endedAt ?? 0) - (interval?.startedAt ?? Number.POSITIVE_INFINITY), 50);
      // What another process sent is found by its key.
      const resumed = yield* (yield* adapterOf(api, "mastodon")).resume(publishCall(account, `key-${account}`));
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
});
