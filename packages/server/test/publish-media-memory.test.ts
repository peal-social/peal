import { describe, expect, it } from "@effect/vitest";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type { PublishPostInput } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { makeConnectionHarness, seedConnectionWorkspace } from "./connection-harness.ts";

const MEBIBYTE = 1024 * 1024;

/** An account whose posts carry a video of `megabytes`, or no media at all. */
const schedulePosts = (input: {
  readonly distinctPerTarget?: boolean;
  readonly megabytes: number | undefined;
  readonly name: string;
  readonly posts: number;
  readonly targets: number;
}) =>
  Effect.gen(function* () {
    const { distinctPerTarget = false, megabytes, name } = input;
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const nowMs = yield* Clock.currentTimeMillis;
    const workspaceId = WorkspaceId.make(`ws_${name}`);
    const socialAccountId = `soc_${name}`;
    yield* seedConnectionWorkspace({ prefix: name, workspaceId });
    yield* vault.storeSocialCredential({
      accountRefId: socialAccountId,
      credentials: {
        accessToken: Redacted.make("jwt"),
        externalAccountId: `did:plc:${name}`,
        handle: `@${name}.example`,
      },
      expiresAtMs: null,
      platform: "bluesky",
      refreshToken: null,
      scopes: "atproto.app-password",
      workspaceId,
      xAnalyticsOptIn: false,
    });
    yield* Effect.forEach(
      Array.from({ length: input.posts }, (_, post) => `post_${name}_${String(post)}`),
      (postId) =>
        store.enqueueJob({
          fingerprint: null,
          id: `pub_${postId}`,
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson: JSON.stringify({
            postId,
            targets: Array.from({ length: input.targets }, (_, target) => ({
              media:
                megabytes === undefined
                  ? []
                  : [
                      {
                        byteSize: megabytes * MEBIBYTE,
                        mimeType: "video/mp4",
                        url: distinctPerTarget
                          ? `https://cdn.example/${postId}_${String(target)}.mp4`
                          : `https://cdn.example/${name}.mp4`,
                      },
                    ],
              platform: "bluesky",
              socialAccountId,
              targetId: `tgt_${String(target)}`,
              text: `${postId} ${String(target)}`,
            })),
            workspaceId,
          }),
          runAtMs: nowMs - 1000,
          targetRef: postId,
          workspaceId,
        }),
      { concurrency: 1 },
    );
  });

/** Publishes everything due, and answers how much media was held at the same time at most. */
const publishAll = Effect.gen(function* () {
  const held = new Map<string, number>();
  const most = { all: 0, workspace: 0 };
  const sent: string[] = [];
  const publish = (post: PublishPostInput) => {
    const workspaceId = post.workspaceId ?? "";
    const bytes = post.media.reduce((sum, { byteSize }) => sum + byteSize, 0);
    const hold = (change: number) =>
      Effect.sync(() => {
        const mine = (held.get(workspaceId) ?? 0) + change;
        held.set(workspaceId, mine);
        most.workspace = Math.max(most.workspace, mine);
        most.all = Math.max(
          most.all,
          [...held.values()].reduce((sum, each) => sum + each, 0),
        );
      });

    return Effect.acquireUseRelease(
      hold(bytes),
      () => Effect.sleep("10 millis"),
      () => hold(-bytes),
    ).pipe(
      Effect.andThen(Effect.sync(() => sent.push(post.text))),
      Effect.as({
        externalPostId: post.text,
        liveVerified: true,
        mode: "direct" as const,
        permalink: `https://social.example/${post.text}`,
        platform: "bluesky" as const,
        threadIds: [],
        warnings: [],
      }),
    );
  };
  const adapter = {
    fetchNativePosts: () => Effect.succeed([]),
    platform: "bluesky" as const,
    publish,
    verifyLive: () => Effect.die(new Error("not used")),
  };
  yield* runPostDispatchOnce().pipe(
    Effect.provideService(SocialAdapterRegistry, { all: [adapter], get: () => adapter }),
  );

  return {
    mostMebibytes: most.all / MEBIBYTE,
    sent,
    workspaceMebibytes: most.workspace / MEBIBYTE,
  };
});

describe("media held in memory while posts go out", () => {
  it.live("stays within a fixed amount, however many large videos are due", () =>
    Effect.gen(function* () {
      const { sharedLayer } = yield* makeConnectionHarness({ config: { billingEnabled: false } });
      yield* Effect.gen(function* () {
        yield* Effect.forEach(
          ["v1", "v2", "v3", "v4"],
          (name) =>
            schedulePosts({
              distinctPerTarget: true,
              megabytes: 100,
              name,
              posts: 2,
              targets: 4,
            }),
          { concurrency: 1 },
        );

        const { mostMebibytes, sent, workspaceMebibytes } = yield* publishAll;
        expect(sent).toHaveLength(32);
        expect(mostMebibytes).toBeLessThanOrEqual(400);
        expect(workspaceMebibytes).toBeLessThanOrEqual(100);
      }).pipe(Effect.provide(sharedLayer));
    }).pipe(Effect.scoped),
  );

  it.live("doesn't hold back small files", () =>
    Effect.gen(function* () {
      const { sharedLayer } = yield* makeConnectionHarness({ config: { billingEnabled: false } });
      yield* Effect.gen(function* () {
        yield* schedulePosts({ megabytes: 5, name: "small", posts: 1, targets: 4 });

        const { sent, workspaceMebibytes } = yield* publishAll;
        expect(sent).toHaveLength(4);
        expect(workspaceMebibytes).toBe(20);
      }).pipe(Effect.provide(sharedLayer));
    }).pipe(Effect.scoped),
  );
});
