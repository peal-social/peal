import { Internals } from "@alchemy.run/domain/Model";
import { assert, describe, expect, it } from "@effect/vitest";
import { CancelPost } from "@peal/domain";
import { ApiKeyId, PostId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { ApiScope } from "@peal/shared/Roles";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { StoredPosts } from "../src/runtime/StoredPosts.ts";
import { startMemoryServer } from "./support/memory-server.ts";
import { postsOf } from "./support/publish-post.ts";
import { storedPostsHolding } from "./support/stored-posts.ts";

const OURS = "ws_one_a";
const THEIRS = "ws_one_b";
const ourId = WorkspaceId.make(OURS);
const PAST = "2026-01-05T10:00:00.000Z";

const Usage = Schema.Struct({
  data: Schema.Struct({ postsPublishedThisMonth: Schema.Int, workspaceId: Schema.String }),
});

/**
 * A server with two workspaces, `owner_a` and `owner_b`. Its lists only follow a command once the
 * test drains the runtime, as they do on a busy server, and its events carry the time of `clock`.
 */
const startServer = Effect.gen(function* () {
  const clock = { now: PAST };
  const server = yield* startMemoryServer({
    runtime: { manual: true, now: () => DateTime.toEpochMillis(DateTime.makeUnsafe(clock.now)) },
  });
  yield* server.signIn("person", "usr_owner");
  for (const [id, token] of [
    [OURS, "owner_a"],
    [THEIRS, "owner_b"],
  ] as const) {
    yield* server.createWorkspace("person", {
      id,
      name: id.replaceAll("_", "-"),
      ownerId: "usr_owner",
    });
    yield* server.signIn(token, "usr_owner", { id, role: "owner" });
  }
  const headers = yield* server.auth.internalSystemHeaders("one-post-reads-test");
  const { drain } = server.runtime.control;
  yield* drain;

  const key = (secret: string, scopes: readonly ApiScope[]) =>
    server.auth.registerApiKey({
      apiKeyId: ApiKeyId.make(secret),
      revoked: false,
      role: "owner",
      scopes: [...scopes],
      secret,
      userId: UserId.make("usr_owner"),
      workspaceId: ourId,
    });

  return {
    ...server,
    approve: (postId: string, token = "owner_a") =>
      server.post(`/v1/posts/${postId}/approve`, { body: '{"revision":0}', token }),
    clock,
    drain,
    headers,
    key,
    ours: postsOf(server.peal, headers, OURS),
    retry: (postId: string, targetId = "tgt_0", token = "owner_a") =>
      server.post(`/v1/posts/${postId}/targets/${targetId}/retry`, { body: "", token }),
    theirs: postsOf(server.peal, headers, THEIRS),
    usage: (token = "owner_a") =>
      Effect.promise(async () => {
        const response = await server.handler(
          new Request("https://api.peal.example/v1/usage", {
            headers: { authorization: `Bearer ${token}` },
          }),
        );

        return Schema.decodeUnknownSync(Usage)(await response.json()).data;
      }),
  };
});

const codeOf = ({ status, text }: { readonly status: number; readonly text: string }) =>
  `${String(status)} ${/"code":"([A-Z_]+)"/u.exec(text)?.[1] ?? "ok"}`;

describe("a request about one post", () => {
  it.live("answers about a post of another workspace as about one that never existed", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.theirs.create("post_theirs");
      yield* server.theirs.schedule("post_theirs", PAST);
      yield* server.theirs.publish("post_theirs", ["failed"]);
      yield* server.ours.create("post_ours");
      yield* server.drain;

      for (const ask of [
        (postId: string) => server.retry(postId),
        (postId: string) => server.approve(postId),
      ]) {
        const theirs = yield* ask("post_theirs");
        const unknown = yield* ask("post_nowhere");
        expect(unknown.status).toBe(404);
        expect({ ...theirs, text: theirs.text.replaceAll("post_theirs", "post_nowhere") }).toEqual(
          unknown,
        );
      }

      // Nothing happened to it: its own workspace can still retry it.
      yield* server.drain;
      const ownRetry = yield* server.retry("post_theirs", "tgt_0", "owner_b");
      const crossRetry = yield* server.retry("post_ours", "tgt_0", "owner_b");
      expect(codeOf(ownRetry)).toBe("200 ok");
      expect(codeOf(crossRetry)).toBe("404 NOT_FOUND");
    }).pipe(Effect.scoped),
  );

  it.live("tells a key that may not read the workspace nothing about its posts", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.key("sk_test_synthetic_publish_only", ["workspace:publish"]);
      yield* server.key("sk_test_synthetic_publisher", ["workspace:read", "workspace:publish"]);
      yield* server.ours.create("post_ours");
      yield* server.drain;

      const known = yield* server.retry("post_ours", "tgt_0", "sk_test_synthetic_publish_only");
      const unknown = yield* server.retry("post_none", "tgt_0", "sk_test_synthetic_publish_only");
      const allowed = yield* server.retry("post_ours", "tgt_0", "sk_test_synthetic_publisher");
      expect(codeOf(known)).toBe("403 FORBIDDEN_SCOPE");
      expect(known).toEqual(unknown);
      expect(codeOf(allowed)).toBe("409 CONFLICT");
    }).pipe(Effect.scoped),
  );

  it.live("knows a post from the moment it is saved, and what happened to it since", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.ours.create("post_new", 2);
      // The list has not followed yet.
      const beforeDrain = yield* server.storedPosts.find(ourId, ["post_new"]);
      expect(beforeDrain).toEqual({});

      const approved = yield* server.approve("post_new");
      const beforeFail = yield* server.retry("post_new");
      expect(codeOf(approved)).toBe("200 ok");
      expect(codeOf(beforeFail)).toBe("409 CONFLICT");

      yield* server.ours.publish("post_new", ["failed", "failed"]);
      const retried = yield* server.retry("post_new");
      // Single-target retry resets ONLY tgt_0; tgt_1 remains failed and can be retried independently,
      // while repeating tgt_0 while it is already pending returns 409 CONFLICT.
      const repeatFirst = yield* server.retry("post_new", "tgt_0");
      const secondRetry = yield* server.retry("post_new", "tgt_1");
      expect(codeOf(retried)).toBe("200 ok");
      expect(codeOf(repeatFirst)).toBe("409 CONFLICT");
      expect(codeOf(secondRetry)).toBe("200 ok");
    }).pipe(Effect.scoped),
  );

  it.live("retries what failed, and nothing else", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const { create, publish, schedule } = server.ours;
      for (const id of ["draft", "scheduled", "publishing", "cancelled", "unconfirmed"]) {
        yield* create(`post_${id}`, 2);
      }
      for (const id of ["published", "partial", "failed"]) {
        yield* create(`post_${id}`, 2);
      }
      yield* schedule("post_scheduled", PAST);
      yield* server.peal.CancelPost(
        new CancelPost({ postId: PostId.make("post_cancelled"), workspaceId: ourId }),
        { headers: server.headers },
      );
      const outcomes = {
        post_failed: ["failed", "failed"],
        post_partial: ["published", "failed"],
        post_published: ["published", "published"],
        post_publishing: ["failed", null],
        post_unconfirmed: ["unconfirmed", "published"],
      } as const;
      for (const [id, statuses] of Object.entries(outcomes)) {
        yield* schedule(id, PAST);
        yield* publish(id, statuses);
      }

      const answers: Record<string, string> = {};
      const ids = ["draft", "scheduled", "publishing", "cancelled", "unconfirmed", "published"];
      for (const id of [...ids, "partial", "failed"]) {
        for (const target of ["tgt_0", "tgt_1", "tgt_none"]) {
          // Asked twice, before the list followed and after: the answer is the same.
          const isMutableRetry =
            (id === "failed" && target !== "tgt_none") ||
            (id === "partial" && target === "tgt_1") ||
            (id === "publishing" && target === "tgt_0");
          const early = isMutableRetry ? undefined : yield* server.retry(`post_${id}`, target);
          yield* server.drain;
          const answer = yield* server.retry(`post_${id}`, target);
          if (early !== undefined) {
            expect(answer).toEqual(early);
          }
          answers[`${id} ${target}`] = codeOf(answer);
        }
      }
      expect(answers).toEqual({
        "cancelled tgt_0": "409 CONFLICT",
        "cancelled tgt_1": "409 CONFLICT",
        "cancelled tgt_none": "404 NOT_FOUND",
        "draft tgt_0": "409 CONFLICT",
        "draft tgt_1": "409 CONFLICT",
        "draft tgt_none": "404 NOT_FOUND",
        "failed tgt_0": "200 ok",
        "failed tgt_1": "200 ok",
        "failed tgt_none": "404 NOT_FOUND",
        "partial tgt_0": "409 TARGET_ALREADY_PUBLISHED",
        "partial tgt_1": "200 ok",
        "partial tgt_none": "404 NOT_FOUND",
        "published tgt_0": "409 TARGET_ALREADY_PUBLISHED",
        "published tgt_1": "409 TARGET_ALREADY_PUBLISHED",
        "published tgt_none": "404 NOT_FOUND",
        "publishing tgt_0": "200 ok",
        "publishing tgt_1": "409 CONFLICT",
        "publishing tgt_none": "404 NOT_FOUND",
        "scheduled tgt_0": "409 CONFLICT",
        "scheduled tgt_1": "409 CONFLICT",
        "scheduled tgt_none": "404 NOT_FOUND",
        "unconfirmed tgt_0": "409 CONFLICT",
        "unconfirmed tgt_1": "409 TARGET_ALREADY_PUBLISHED",
        "unconfirmed tgt_none": "404 NOT_FOUND",
      });
    }).pipe(Effect.scoped),
  );
});

describe("the posts published in a month", () => {
  it.live("count from when they went out, in UTC, whenever they were planned for", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const { create, publish, schedule } = server.ours;
      const count = (now: string) =>
        server.storedPosts.countPublishedInUtcMonth(ourId, DateTime.makeUnsafe(now));
      const publishAt = (
        id: string,
        { at, outcomes }: { readonly at: string; readonly outcomes: Parameters<typeof publish>[1] },
      ) =>
        Effect.gen(function* () {
          yield* create(id, outcomes.length);
          yield* schedule(id, "2027-01-31T22:00:00.000Z");
          server.clock.now = at;
          yield* publish(id, outcomes);
          yield* server.drain;
        });
      const initialCount = yield* count("2027-01-31T12:00:00.000Z");
      expect(initialCount).toBe(0);

      yield* publishAt("post_last", { at: "2027-01-31T23:59:59.999Z", outcomes: ["published"] });
      yield* publishAt("post_first", { at: "2027-02-01T00:00:00.000Z", outcomes: ["published"] });
      yield* publishAt("post_partial", {
        at: "2027-02-28T23:59:59.999Z",
        outcomes: ["published", "failed"],
      });
      yield* publishAt("post_failed", { at: "2027-02-10T00:00:00.000Z", outcomes: ["failed"] });
      yield* publishAt("post_unknown", {
        at: "2027-02-10T00:00:00.000Z",
        outcomes: ["unconfirmed"],
      });
      yield* publishAt("post_under_way", {
        at: "2027-02-10T00:00:00.000Z",
        outcomes: ["published", null],
      });
      yield* create("post_draft");
      yield* create("post_planned");
      yield* schedule("post_planned", "2027-02-20T00:00:00.000Z");
      yield* server.theirs.create("post_theirs");
      yield* server.theirs.schedule("post_theirs", "2027-02-20T00:00:00.000Z");
      yield* server.theirs.publish("post_theirs", ["published"]);
      yield* server.drain;

      const counts = {
        february: ["2027-02-01T00:00:00.000Z", "2027-02-28T23:59:59.999Z"],
        january: ["2027-01-01T00:00:00.000Z", "2027-01-31T23:59:59.999Z"],
        march: ["2027-03-01T00:00:00.000Z"],
        otherYears: ["2026-01-31T23:59:59.999Z", "2028-02-01T00:00:00.000Z"],
      };
      const counted = yield* Effect.all(
        Record.map(counts, (moments) => Effect.forEach(moments, count, { concurrency: 1 })),
        { concurrency: 1 },
      );
      expect(counted).toEqual({
        february: [2, 2],
        january: [1, 1],
        march: [0],
        otherYears: [0, 0],
      });

      // Sent again a month later, a post stays in the month it first went out.
      yield* schedule("post_partial", "2027-03-02T00:00:00.000Z");
      server.clock.now = "2027-03-02T00:00:00.000Z";
      yield* publish("post_partial", [null, "published"]);
      yield* server.drain;
      const febAfterRetry = yield* count("2027-02-15T00:00:00.000Z");
      const marAfterRetry = yield* count("2027-03-15T00:00:00.000Z");
      expect(febAfterRetry).toBe(2);
      expect(marAfterRetry).toBe(0);

      // A new post published in March invalidates the cached monthly counts immediately.
      yield* publishAt("post_march", { at: "2027-03-05T12:00:00.000Z", outcomes: ["published"] });
      const marAfterNew = yield* count("2027-03-15T00:00:00.000Z");
      expect(marAfterNew).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.live("count by their planned time when they are older than the published one", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const post = (
        status: string,
        {
          rest = {},
          scheduledAt,
        }: {
          readonly rest?: Readonly<Record<string, string | null>>;
          readonly scheduledAt: string | null;
        },
      ) => ({
        partCount: 1,
        previewText: "Synthetic",
        revision: 0,
        scheduledAt,
        status,
        targetCount: 1,
        ...rest,
      });
      const february = "2027-02-10T00:00:00.000Z";
      const posts = {
        post_never_published: post("scheduled", { scheduledAt: february }),
        post_no_time: post("published", { scheduledAt: null }),
        post_null_time: post("partialFailure", {
          rest: { publishedAt: null },
          scheduledAt: february,
        }),
        post_offset_feb_utc: post("published", {
          rest: {
            publishedAt: "2027-01-31T23:30:00-02:00",
          },
          scheduledAt: february,
        }),
        post_old: post("published", { scheduledAt: february }),
        post_other_month: post("published", {
          rest: { publishedAt: "2027-03-01T00:00:00.000Z" },
          scheduledAt: february,
        }),
      };
      const service = yield* StoredPosts.pipe(
        Effect.provide(
          storedPostsHolding(posts).pipe(Layer.provide(Layer.succeed(Internals, server.internals))),
        ),
      );
      const febCount = yield* service.countPublishedInUtcMonth(
        ourId,
        DateTime.makeUnsafe(february),
      );
      const janCount = yield* service.countPublishedInUtcMonth(
        ourId,
        DateTime.makeUnsafe("2027-01-15T00:00:00.000Z"),
      );
      expect(febCount).toBe(3);
      expect(janCount).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.live("are the ones of the workspace that asks", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const now = yield* DateTime.now;
      server.clock.now = DateTime.formatIso(now);
      yield* server.theirs.create("post_theirs");
      yield* server.theirs.schedule("post_theirs", PAST);
      yield* server.theirs.publish("post_theirs", ["published"]);
      yield* server.drain;

      const ourUsage = yield* server.usage();
      const theirUsage = yield* server.usage("owner_b");
      expect(ourUsage).toEqual({ postsPublishedThisMonth: 0, workspaceId: OURS });
      expect(theirUsage).toEqual({
        postsPublishedThisMonth: 1,
        workspaceId: THEIRS,
      });
    }).pipe(Effect.scoped),
  );
});

describe("a few posts of the list", () => {
  it.live("read as the whole list shows them, and only from their workspace", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.ours.create("post_a", 2);
      yield* server.ours.create("post_b");
      yield* server.theirs.create("post_theirs");
      yield* server.ours.schedule("post_a", PAST);
      yield* server.ours.publish("post_a", ["published", "failed"]);
      yield* server.drain;

      const view = yield* server.peal.WorkspacePosts.get(ourId, { headers: server.headers });
      const wanted = ["post_b", "post_a", "post_a", "post_theirs", "post_none", "constructor"];
      const found = yield* server.storedPosts.find(ourId, wanted);
      const emptyAsk = yield* server.storedPosts.find(ourId, []);
      const emptyWorkspace = yield* server.storedPosts.find(WorkspaceId.make("ws_empty"), wanted);
      expect(Object.keys(found).toSorted()).toEqual(["post_a", "post_b"]);
      expect(found).toEqual({ post_a: view?.posts["post_a"], post_b: view?.posts["post_b"] });
      expect(emptyAsk).toEqual({});
      expect(emptyWorkspace).toEqual({});
    }).pipe(Effect.scoped),
  );
});

describe("a post read from a network", () => {
  it.live("is matched with the Peal post published to the same account, and no other", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const publishedAs = (target: Readonly<Record<string, string>>) => ({
        partCount: 1,
        previewText: "Synthetic",
        publishedAt: PAST,
        revision: 0,
        scheduledAt: null,
        status: "published",
        targetCount: 1,
        targets: [{ platform: "youtube", socialAccountId: "sa_1", status: "published", ...target }],
      });
      const service = yield* StoredPosts.pipe(
        Effect.provide(
          storedPostsHolding({
            post_by_id: publishedAs({ platformPostId: "native_1" }),
            post_failed: publishedAs({ platformPostId: "native_failed", status: "failed" }),
            post_facebook: publishedAs({ permalink: "https://www.facebook.com/page_7" }),
            post_unlisted: { previewText: "Synthetic", status: "published" },
            post_video_a: publishedAs({ permalink: "https://www.youtube.com/watch?v=a" }),
            post_video_b: publishedAs({ permalink: "https://www.youtube.com/watch?v=b" }),
            post_without_address: publishedAs({ permalink: "not an address" }),
            post_x: publishedAs({ permalink: "https://x.com/old_name/status/55" }),
          }).pipe(Layer.provide(Layer.succeed(Internals, server.internals))),
        ),
      );
      const findPublishedPost = yield* service.publishedPostFinder(ourId);
      const find = (
        platformPostId: string,
        {
          permalink,
          socialAccountId = "sa_1",
        }: { readonly permalink: string; readonly socialAccountId?: string },
      ) =>
        pipe(
          findPublishedPost({ permalink, platformPostId, socialAccountId }),
          Option.map(({ postId }) => String(postId)),
          Option.getOrNull,
        );

      assert.strictEqual(
        find("native_1", { permalink: "https://example.test/moved" }),
        "post_by_id",
      );
      assert.isNull(
        find("native_1", { permalink: "https://example.test/moved", socialAccountId: "sa_2" }),
      );
      assert.isNull(find("native_failed", { permalink: "https://example.test/failed" }));
      assert.strictEqual(
        find("a", { permalink: "https://youtube.com/watch?v=a&utm_source=share" }),
        "post_video_a",
      );
      assert.strictEqual(
        find("b", { permalink: "https://www.youtube.com/watch?v=b" }),
        "post_video_b",
      );
      assert.isNull(find("c", { permalink: "https://www.youtube.com/watch?v=c" }));
      assert.strictEqual(find("55", { permalink: "https://x.com/new_name/status/55/" }), "post_x");
      assert.strictEqual(
        find("page_7", { permalink: "https://www.facebook.com/page/posts/9" }),
        "post_facebook",
      );
      assert.isNull(find("other", { permalink: "not an address" }));

      const found = Option.getOrUndefined(
        findPublishedPost({ permalink: null, platformPostId: "native_1", socialAccountId: "sa_1" }),
      );
      assert.strictEqual(found?.previewText, "Synthetic");
      assert.strictEqual(
        found === undefined || found.publishedAt === null
          ? null
          : DateTime.toEpochMillis(found.publishedAt),
        DateTime.toEpochMillis(DateTime.makeUnsafe(PAST)),
      );

      const findInEmptyWorkspace = yield* server.storedPosts.publishedPostFinder(
        WorkspaceId.make("ws_empty"),
      );
      assert.isTrue(
        Option.isNone(
          findInEmptyWorkspace({
            permalink: null,
            platformPostId: "native_1",
            socialAccountId: "sa_1",
          }),
        ),
      );
    }).pipe(Effect.scoped),
  );
});
