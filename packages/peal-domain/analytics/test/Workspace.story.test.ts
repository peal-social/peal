import * as Domain from "@alchemy.run/domain";
import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { Analytics, AnalyticsHandlers } from "../src/Analytics.model.ts";
import { countingOf } from "../src/Counting.ts";
import { InternalApi } from "../src/InternalApi.api.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { PostNotFound, PostSnapshots } from "../src/Post/PostSnapshots.query.ts";
import { RefreshPost } from "../src/Post/RefreshPost.command.ts";
import { InvalidRange } from "../src/Range.ts";
import { Reader } from "../src/Reader.external.ts";
import { memorySnapshots, Snapshots } from "../src/Snapshots.ts";
import { RefreshSocialAccount } from "../src/SocialAccount/RefreshSocialAccount.command.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import {
  SocialAccountNotFound,
  SocialAccountSnapshots,
} from "../src/SocialAccount/SocialAccountSnapshots.query.ts";
import { SocialAccountTracked } from "../src/SocialAccount/TrackSocialAccount.command.ts";
import { Usage } from "../src/Usage.external.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { Summary } from "../src/Workspace/Summary.query.ts";
import {
  a1,
  claim1,
  p1,
  socialAccount1,
  post1,
  post2,
  reader,
  story,
  t1,
  time,
  track,
  tracked,
  workspace,
  ws,
} from "./fixtures.ts";
import { day, twoPostsRead } from "./twoPosts.ts";

describe("the workspace's summary", () => {
  it.effect(
    "sums the latest metrics of the posts published in the range, a count no post gives staying null",
    () =>
      story(
        ...twoPostsRead,
        reader(),
        Story.query(Summary, { from: day("2026-11-20"), to: day("2026-11-20") }, (summary) => {
          assert.deepStrictEqual(summary.totals, {
            posts: 2,
            likes: 8,
            comments: 2,
            shares: 4,
            quotes: null,
            impressions: 40,
            clicks: null,
            reach: null,
            saves: null,
            views: null,
          });
          assert.deepStrictEqual(
            summary.socialAccounts.map((line) => [
              line.socialAccountId,
              line.followers,
              line.totals.posts,
            ]),
            [[a1, 120, 2]],
          );
        }),
        Story.query(Summary, { from: day("2026-11-21"), to: day("2026-11-30") }, (summary) =>
          assert.strictEqual(summary.totals.posts, 0),
        ),
      ),
  );

  it.effect("a range longer than a report covers is refused", () =>
    story(
      reader(),
      Story.query(Summary, { from: day("2025-01-01"), to: day("2026-11-20") }),
      Story.rejected(InvalidRange.make({ maxDays: 366 })),
    ),
  );
});

describe("erasing a workspace", () => {
  it.effect(
    "removes its posts, its social accounts and every snapshot, and tracks nothing of it again",
    () =>
      story(
        ...twoPostsRead,
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(workspace, WorkspaceErased.make()),
        Story.state(post1, { _tag: "Absent" }),
        Story.state(post2, { _tag: "Absent" }),
        Story.state(socialAccount1, { _tag: "Absent" }),
        reader(),
        Story.query(PostSnapshots, { targetId: t1 }),
        Story.rejected(PostNotFound.make({ targetId: t1 })),
        Story.query(SocialAccountSnapshots, {
          socialAccountId: a1,
          from: day("2026-11-20"),
          to: day("2026-11-20"),
        }),
        Story.rejected(SocialAccountNotFound.make({ socialAccountId: a1 })),
        // Publishing's late news of a post of the erased workspace tracks nothing.
        Story.when(track()),
        Story.then(post1),
        // Their deadlines find nothing to refresh.
        Story.clock("2026-11-20T12:00:00Z"),
        Story.then(post1),
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(workspace),
      ),
  );

  it.effect("a post the erasure missed is removed at its next turn, without a read", () =>
    story(
      Story.given(workspace, WorkspaceErased.make()),
      Story.given(post1, tracked("2026-11-20T11:00:00Z")),
      Story.when(RefreshPost.make({ targetId: t1, due: time("2026-11-20T11:00:00Z") })),
      Story.state(post1, { _tag: "Absent" }),
    ),
  );

  it.effect(
    "a social account the erasure missed is removed at its next turn, without a read or rescheduling",
    () =>
      story(
        Story.given(workspace, WorkspaceErased.make()),
        Story.given(
          socialAccount1,
          SocialAccountTracked.make({
            workspaceId: ws,
            platform: "mastodon",
            claim: claim1,
            next: time("2026-11-20T10:30:00Z"),
            from: null,
          }),
        ),
        Story.when(
          RefreshSocialAccount.make({ socialAccountId: a1, due: time("2026-11-20T10:30:00Z") }),
        ),
        Story.state(socialAccount1, { _tag: "Absent" }),
      ),
  );

  it.live("erasure drops post and social account aggregates before erasing snapshots", () =>
    Effect.gen(function* () {
      let onErase: Effect.Effect<void> = Effect.void;
      const observed: Array<{ readonly post: string; readonly socialAccount: string }> = [];
      const baseSnapshots = memorySnapshots();
      const observedSnapshots = Layer.effect(
        Snapshots,
        Effect.map(Snapshots, (base) =>
          Snapshots.of({
            ...base,
            eraseWorkspace: (workspaceId) =>
              Effect.gen(function* () {
                yield* onErase;
                yield* base.eraseWorkspace(workspaceId);
              }),
          }),
        ),
      ).pipe(Layer.provide(baseSnapshots));
      const noReader = Reader.toLayer(
        Effect.succeed({
          post: () => Effect.die("unexpected post read"),
          socialAccount: () => Effect.die("unexpected socialAccount read"),
        }),
      );
      const noUsage = Usage.toLayer(
        Effect.succeed({
          claim: () => Effect.succeed({ fresh: true }),
          giveBack: () => Effect.succeed({}),
        }),
      );
      const model = Analytics.layer(AnalyticsHandlers).pipe(
        Layer.provideMerge(observedSnapshots),
        Layer.provide(Layer.mergeAll(Domain.InMemory, countingOf(["mastodon"]), noReader, noUsage)),
      );
      const layer = Layer.mergeAll(
        model,
        InternalApi.layerClientInProcess.pipe(Layer.provide(model)),
      );
      yield* Effect.gen(function* () {
        const api = yield* InternalApi.Client;
        const posts = yield* Post;
        const socialAccounts = yield* SocialAccount;
        const snapshots = yield* Snapshots;

        yield* api.TrackSocialAccount({
          socialAccountId: a1,
          workspaceId: ws,
          platform: "mastodon",
          claim: claim1,
        });
        yield* api.TrackPost({
          targetId: t1,
          postId: p1,
          workspaceId: ws,
          socialAccountId: a1,
          platform: "mastodon",
          platformPostId: `status-${t1}`,
          permalink: null,
          publishedAt: time(new Date().toISOString()),
          source: "peal",
        });
        yield* Effect.repeat(
          Effect.all([snapshots.postsIn(ws), snapshots.socialAccountsIn(ws)], { concurrency: 1 }),
          {
            schedule: Schedule.spaced("10 millis"),
            until: ([p, a]) => p.includes(t1) && a.includes(a1),
            times: 200,
          },
        );

        onErase = Effect.gen(function* () {
          const postState = yield* posts.get(t1);
          const accountState = yield* socialAccounts.get(a1);
          observed.push({ post: postState._tag, socialAccount: accountState._tag });
        });

        yield* api.EraseWorkspace({ workspaceId: ws });
        yield* Effect.repeat(
          Effect.sync(() => observed.length),
          {
            schedule: Schedule.spaced("10 millis"),
            until: (count) => count > 0,
            times: 200,
          },
        );

        assert.deepStrictEqual(observed, [{ post: "Absent", socialAccount: "Absent" }]);
      }).pipe(Effect.provide(layer));
    }),
  );
});
