import { describe, expect, it } from "@effect/vitest";
import { ConnectSocialAccount, CreatePost, PealApi, SchedulePost } from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { DEFAULT_JOB_LEASE_MS } from "../src/db/OperationalStoreTypes.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import {
  jsonReply,
  makeConnectionHarness,
  scheduleDueXPost,
  seedConnectionWorkspace,
  seedXAccount,
  xConfig,
} from "./connection-harness.ts";

const DID = "did:plc:slow";
const CUSTOMER = WorkspaceId.make("ws_customer");
/** Too many parts to finish: a server that takes 14 s an answer uses the whole time a thread gets. */
const THREAD_PARTS = 24;

/** Lets virtual time pass, and gives the work that uses real promises (encryption) time to run. */
const passSeconds = (seconds: number) =>
  Effect.gen(function* () {
    for (let second = 0; second < seconds; second += 1) {
      yield* TestClock.adjust("1 second");
      yield* Effect.promise(() => Bun.sleep(1));
    }
  });

/** Runs `use` with a Bluesky server that answers in 14 s, and an X that answers at once. */
const withSlowServer = <A, E, R>(
  use: (seen: { xPosts: number }, drain: Effect.Effect<void>) => Effect.Effect<A, E, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const seen = { slowCalls: 0, xPosts: 0 };
      const { runtime, sharedLayer } = yield* makeConnectionHarness({
        config: { billingEnabled: false, ...xConfig },
        onOutbound: (request) => {
          const { hostname, pathname } = new URL(request.url);
          if (hostname.startsWith("pds.")) {
            seen.slowCalls += 1;
            const uri = `at://${DID}/app.bsky.feed.post/${String(seen.slowCalls)}`;

            return Effect.sleep("14 seconds").pipe(Effect.as(jsonReply({ cid: "cid1", uri })));
          }
          if (pathname === "/2/tweets") {
            seen.xPosts += 1;

            return jsonReply({ data: { id: String(seen.xPosts), text: "x" } });
          }

          return jsonReply({});
        },
      });

      return yield* use(seen, Effect.asVoid(runtime.control.drain)).pipe(
        Effect.provide(sharedLayer),
      );
    }),
  );

/** A workspace whose Bluesky account lives on its own slow server. */
const seedSlowWorkspace = (name: string) =>
  Effect.gen(function* () {
    const workspaceId = WorkspaceId.make(`ws_${name}`);
    const socialAccountId = SocialAccountId.make(`soc_${name}`);
    yield* seedConnectionWorkspace({ prefix: name, tier: "pro", workspaceId });
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;
    const handle = `@${name}.example`;
    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: name,
        externalAccountId: DID,
        handle,
        loginKind: null,
        platform: "bluesky",
        socialAccountId,
        tokenExpiresAt: null,
        vaultRef: `vault:${workspaceId}:${socialAccountId}`,
        workspaceId,
      }),
      { headers: Headers.fromInput({ authorization: `Bearer ${name}_owner` }) },
    );
    yield* vault.storeSocialCredential({
      accountRefId: socialAccountId,
      credentials: {
        accessToken: Redacted.make("jwt"),
        externalAccountId: DID,
        handle,
        serviceUrl: `https://pds.${name}.example`,
      },
      expiresAtMs: null,
      platform: "bluesky",
      refreshToken: null,
      scopes: "atproto.app-password",
      workspaceId,
      xAnalyticsOptIn: false,
    });

    return { name, socialAccountId, workspaceId };
  });

const scheduleSlowPost = (
  owner: Effect.Success<ReturnType<typeof seedSlowWorkspace>>,
  key: string,
  targetCount = 1,
) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const nowMs = yield* Clock.currentTimeMillis;
    const headers = Headers.fromInput({ authorization: `Bearer ${owner.name}_owner` });
    const postId = PostId.make(`post_${owner.name}_${key}`);
    const partsFor = (label: string) =>
      Array.from({ length: THREAD_PARTS }, (_, index) => ({
        mediaIds: [],
        text: `${key} ${label} ${String(index)}`,
      }));
    yield* peal.CreatePost(
      new CreatePost({
        idempotencyKey: `ik_${postId}`,
        parts: partsFor("all"),
        postId,
        targets: Array.from({ length: targetCount }, (_, index) => ({
          options: { platform: "bluesky" as const },
          overrideParts: partsFor(String(index)),
          platform: "bluesky" as const,
          socialAccountId: owner.socialAccountId,
          targetId: PostTargetId.make(`tgt_${postId}_${String(index)}`),
        })),
        workspaceId: owner.workspaceId,
      }),
      { headers },
    );
    yield* peal.SchedulePost(
      new SchedulePost({
        postId,
        scheduledAt: DateTime.makeUnsafe(nowMs - 60_000),
        timeZone: TimeZone.make("UTC"),
        workspaceId: owner.workspaceId,
      }),
      { headers },
    );

    return postId;
  });

const seedCustomer = Effect.gen(function* () {
  yield* seedConnectionWorkspace({ prefix: "customer", tier: "pro", workspaceId: CUSTOMER });

  return yield* seedXAccount({
    accountId: "soc_x_customer",
    oauthClientId: "x_peal_client",
    prefix: "customer",
    workspaceId: CUSTOMER,
  });
});

const scheduleCustomerPost = (socialAccountId: SocialAccountId) =>
  scheduleDueXPost({
    postId: "post_customer",
    prefix: "customer",
    socialAccountId,
    text: "On time",
    workspaceId: CUSTOMER,
  });

describe("scheduled posts of several workspaces", () => {
  it.effect("go out while one workspace has more slow posts than there are slots", () =>
    withSlowServer((seen, drain) =>
      Effect.gen(function* () {
        const slow = yield* seedSlowWorkspace("slow");
        const xAccount = yield* seedCustomer;
        yield* Effect.forEach(["a", "b", "c", "d", "e"], (key) => scheduleSlowPost(slow, key), {
          concurrency: 1,
        });
        yield* scheduleCustomerPost(xAccount);
        yield* drain;

        const cycle = yield* Effect.forkChild(runPostDispatchOnce());
        yield* passSeconds(20);

        expect(seen.xPosts).toBe(1);
        yield* Fiber.interrupt(cycle);
      }),
    ),
  );

  it.effect("go out while many workspaces publish to slow servers of their own", () =>
    withSlowServer((seen, drain) =>
      Effect.gen(function* () {
        yield* Effect.forEach(
          ["s1", "s2", "s3", "s4", "s5", "s6"],
          (name) =>
            Effect.flatMap(seedSlowWorkspace(name), (owner) => scheduleSlowPost(owner, "a")),
          { concurrency: 1 },
        );
        const xAccount = yield* seedCustomer;
        yield* scheduleCustomerPost(xAccount);
        yield* drain;

        const cycle = yield* Effect.forkChild(runPostDispatchOnce());
        yield* passSeconds(20);

        expect(seen.xPosts).toBe(1);
        yield* Fiber.interrupt(cycle);
      }),
    ),
  );

  it.effect("go out when they become due while a slow post is still running", () =>
    withSlowServer((seen, drain) =>
      Effect.gen(function* () {
        const slow = yield* seedSlowWorkspace("slow");
        const xAccount = yield* seedCustomer;
        yield* scheduleSlowPost(slow, "a");
        yield* drain;

        const cycle = yield* Effect.forkChild(runPostDispatchOnce());
        yield* passSeconds(20);
        yield* scheduleCustomerPost(xAccount);
        yield* drain;
        yield* passSeconds(20);

        expect(cycle.pollUnsafe()).toBeUndefined();
        expect(seen.xPosts).toBe(1);
        yield* Fiber.interrupt(cycle);
      }),
    ),
  );

  it.effect("are not taken again while they run longer than a lease", () =>
    withSlowServer((_seen, drain) =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const slow = yield* seedSlowWorkspace("slow");
        const postId = yield* scheduleSlowPost(slow, "a", 16);
        yield* drain;

        const jobId = publishJobId(slow.workspaceId, postId).id;
        const cycle = yield* Effect.forkChild(runPostDispatchOnce());
        yield* passSeconds(DEFAULT_JOB_LEASE_MS / 1000 + 30);

        const whileRunning = yield* store.claimDueJobs("publishPost", { limit: 10 });
        expect(whileRunning).toEqual([]);
        const running = yield* store.getJob(jobId);
        expect(running).toMatchObject({ attempts: 1, status: "running" });

        // A worker that stopped no longer renews its lease, so another one takes over.
        yield* Fiber.interrupt(cycle);
        yield* TestClock.adjust(DEFAULT_JOB_LEASE_MS + 1000);
        const takenOver = yield* store.claimDueJobs("publishPost", { limit: 10 });
        expect(takenOver).toMatchObject([{ id: jobId }]);
      }),
    ),
  );

  it.effect(
    "hold a slot for a limited time, however many accounts are on a slow server",
    () =>
      withSlowServer((_seen, drain) =>
        Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const slow = yield* seedSlowWorkspace("slow");
          const postId = yield* scheduleSlowPost(slow, "a", 60);
          yield* drain;

          const cycle = yield* Effect.forkChild(runPostDispatchOnce());
          yield* passSeconds(15 * 60);

          expect(cycle.pollUnsafe()).toBeDefined();
          yield* drain;
          const view = yield* peal.WorkspacePosts.get(slow.workspaceId, {
            headers: Headers.fromInput({ authorization: "Bearer slow_owner" }),
          });
          const statuses = (view?.posts[postId]?.targets ?? []).map(({ status }) => status);
          const count = (wanted: string) => statuses.filter((status) => status === wanted).length;
          expect(count("published")).toBeGreaterThan(8);
          expect(count("failed")).toBeGreaterThan(8);
          expect(count("published") + count("failed")).toBe(60);
          const job = yield* store.getJob(publishJobId(slow.workspaceId, postId).id);
          expect(job?.status).toBe("failed");
          expect(job?.lastError).toContain("too slow");
        }),
      ),
    30_000,
  );
});
