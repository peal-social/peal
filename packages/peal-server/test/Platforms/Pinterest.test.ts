import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { Reached } from "../../src/Platforms/Adapter.ts";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { UploadChunk } from "../../src/Platforms/MediaFiles.ts";
import { pinterestAdapter } from "../../src/Platforms/Pinterest/PinterestAdapter.ts";
import { pinterestLookups } from "../../src/Platforms/Pinterest/PinterestLookups.ts";
import { pinterestMetrics } from "../../src/Platforms/Pinterest/PinterestMetrics.ts";
import type { PinterestSettings } from "../../src/Platforms/Pinterest/PinterestSettings.ts";
import { fakeHttp, type Handler } from "./fakeServers.ts";
import { manyFiles, video } from "./manyFiles.ts";
import { fakePinterest } from "./pinterestFake.ts";
import { callOf, socialAccountId } from "./support.ts";

// The Pinterest adapters against a fake Pinterest: a sign-in with comma
// scopes and Basic credentials, a Pin of an image Pinterest fetches, a
// video registered, sent to the store and processed, the board the
// options name (refused without one), a lost answer looked up among the
// board's Pins and never sent twice, deletion, a refused token and the
// continuous refresh, a Pin's analytics and the account's counters, the
// boards and sections lookups.

const api = "https://api.pinterest.test";
const store = "https://uploads.pinterest.test";
const redirectUri = "https://app.peal.test/connect/pinterest/callback";
const app = { id: "synthetic-pinterest-app", secret: "synthetic-pinterest-secret" };
const settings: PinterestSettings = {
  client: { clientId: app.id, clientSecret: Redacted.make(app.secret) },
  api: new URL(api),
  authorization: new URL("https://www.pinterest.test/oauth/"),
  processingPoll: Duration.millis(5),
  processingPolls: 20,
};
const onBoard = {
  platform: "pinterest" as const,
  boardId: "1001",
  title: "A synthetic Pin",
  link: "https://peal.example/pin",
};

const setUp = Effect.gen(function* () {
  const pinterest = fakePinterest(app);
  const http = fakeHttp({ [api]: pinterest.apiHandler, [store]: pinterest.storeHandler });
  const files = manyFiles();
  const context = Layer.mergeAll(http.layer, files.layer, MemoryCallNotes);
  const adapter = yield* pinterestAdapter(settings).pipe(Effect.provide(context));
  const metrics = yield* pinterestMetrics(settings).pipe(Effect.provide(context));
  const lookups = yield* pinterestLookups(settings).pipe(Effect.provide(context));
  if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("Pinterest signs in on a page");
  const started = yield* adapter.signIn.start({
    state: "synthetic-state",
    redirectUri,
    server: null,
  });
  const { code, scope } = pinterest.approve(started.url);
  const [reached] = yield* adapter.signIn.complete({
    code,
    redirectUri,
    kept: started.kept,
    server: null,
  });
  if (reached === undefined) return yield* Effect.die("one account reached");

  return { pinterest, http, adapter, metrics, lookups, scope, reached, files };
});

const grantOf = (reached: Reached) => ({ socialAccountId, secret: reached.secret });

describe("Pinterest", () => {
  it.effect(
    "signs in with comma-separated scopes and the app's Basic credentials, and reads the account",
    () =>
      Effect.gen(function* () {
        const { scope, reached } = yield* setUp;
        assert.strictEqual(
          scope,
          "boards:read,boards:write,pins:read,pins:write,user_accounts:read",
        );
        assert.strictEqual(reached.platformAccountId, "77001");
        assert.strictEqual(reached.handle, "@synthetic_pins");
        assert.strictEqual(reached.displayName, "Synthetic Pins");
        assert.strictEqual(reached.lifetime._tag, "Renewable");
      }),
  );

  it.effect(
    "an image Pin goes to the board the options name, Pinterest fetching the image from its signed address",
    () =>
      Effect.gen(function* () {
        const { pinterest, adapter, reached } = yield* setUp;
        const call = yield* callOf(reached.secret, "key-image", { options: onBoard });
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        const [pin] = pinterest.pins();
        assert.deepStrictEqual(pin?.body["media_source"], {
          source_type: "image_url",
          url: "https://bucket.invalid/synthetic/asset-platforms-image",
        });
        assert.strictEqual(pin?.body["alt_text"], "A synthetic pixel");
        assert.strictEqual(pin?.body["title"], "A synthetic Pin");
        assert.strictEqual(
          outcome._tag === "Live" ? outcome.permalink : null,
          `https://www.pinterest.com/pin/${pin?.id}/`,
        );
      }),
  );

  it.effect("a Pin without a board, or without a file, is refused before anything is sent", () =>
    Effect.gen(function* () {
      const { pinterest, adapter, reached } = yield* setUp;
      const noBoardCall = yield* callOf(reached.secret, "key-noboard");
      const noBoard = yield* adapter.publish(noBoardCall).pipe(Effect.flip);
      assert.deepStrictEqual(
        [noBoard._tag, "code" in noBoard ? noBoard.code : null],
        ["ContentRefused", "boardMissing"],
      );
      const noFileCall = yield* callOf(reached.secret, "key-nofile", {
        media: [],
        options: onBoard,
      });
      const noFile = yield* adapter.publish(noFileCall).pipe(Effect.flip);
      assert.deepStrictEqual(
        [noFile._tag, "code" in noFile ? noFile.code : null],
        ["MediaRefused", "mediaRequired"],
      );
      assert.strictEqual(pinterest.pins().length, 0);
    }),
  );

  it.live(
    "a video Pin: registered, sent to the store with its form fields, processed, then made",
    () =>
      Effect.gen(function* () {
        const { pinterest, adapter, reached } = yield* setUp;
        pinterest.processFor(2);
        const call = yield* callOf(reached.secret, "key-video", {
          media: [{ assetId: video, altText: "" }],
          options: { ...onBoard, coverSecond: 2 },
        });
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        const [uploaded] = [...pinterest.media().values()];
        assert.isAbove(uploaded?.uploaded ?? 0, 5 * 1024 * 1024);
        assert.deepStrictEqual(pinterest.pins()[0]?.body["media_source"], {
          source_type: "video_id",
          media_id: "5001",
          cover_image_key_frame_time: 2,
        });
      }),
  );

  it.live(
    "the video goes to the store streamed, a chunk in memory at a time, after it took an upload slot",
    () =>
      Effect.gen(function* () {
        const { pinterest, adapter, reached, files } = yield* setUp;
        pinterest.processFor(1);
        const call = yield* callOf(reached.secret, "key-streamed", {
          media: [{ assetId: video, altText: "" }],
          options: onBoard,
        });
        const outcome = yield* adapter
          .publish(call)
          .pipe(Effect.provideService(UploadChunk, 1024 * 1024));
        assert.strictEqual(outcome._tag, "Live");
        const [uploaded] = [...pinterest.media().values()];
        // Five megabytes and more, in six chunks of a megabyte at most, the form's own parts besides.
        assert.isAbove(uploaded?.streamed?.chunks ?? 0, 6);
        assert.isAtMost(uploaded?.streamed?.largest ?? Infinity, 1024 * 1024);
        assert.isAtMost(files.largestRead(), 1024 * 1024);
        assert.deepStrictEqual(files.held(), [video]);
      }),
  );

  it.effect("a board that is not the account's is Pinterest's refusal, its code kept", () =>
    Effect.gen(function* () {
      const { adapter, reached } = yield* setUp;
      const call = yield* callOf(reached.secret, "key-board", {
        options: { ...onBoard, boardId: "9" },
      });
      const refused = yield* adapter.publish(call).pipe(Effect.flip);
      assert.deepStrictEqual(
        [refused._tag, "code" in refused ? refused.code : null],
        ["ContentRefused", "pinterest2001"],
      );
    }),
  );

  it.effect(
    "a Pin whose answer was lost is found on its board, never made twice; one never sent is unavailable",
    () =>
      Effect.gen(function* () {
        const { pinterest, http, adapter, reached } = yield* setUp;
        const call = yield* callOf(reached.secret, "key-lost", { options: onBoard });
        yield* http.next(
          api,
          (request) => request.method === "POST" && request.path === "/v5/pins",
          "loseAnswer",
        );
        const lost = yield* adapter.publish(call);
        assert.deepStrictEqual(lost, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const resumed = yield* adapter.resume(call);
        assert.strictEqual(
          resumed._tag === "Live" ? resumed.platformPostId : null,
          pinterest.pins()[0]?.id,
        );
        assert.strictEqual(pinterest.pins().length, 1);
        const unreached = yield* pinterestAdapter(settings).pipe(
          Effect.provide([fakeHttp({}).layer, manyFiles().layer, MemoryCallNotes]),
        );
        assert.strictEqual((yield* unreached.publish(call).pipe(Effect.flip))._tag, "Unavailable");
      }),
  );

  for (const status of [302, 307]) {
    it.effect(
      `a Pin answered ${status} to another origin is never live, and nothing is sent there`,
      () =>
        Effect.gen(function* () {
          const pinterest = fakePinterest(app);
          const elsewhere: Array<string> = [];
          const redirecting: Handler = (request) =>
            request.method === "POST" && request.path === "/v5/pins"
              ? { status, headers: { location: "https://elsewhere.test/v5/pins" } }
              : pinterest.apiHandler(request);
          const http = fakeHttp({
            [api]: redirecting,
            [store]: pinterest.storeHandler,
            "https://elsewhere.test": (request) => {
              elsewhere.push(request.path);
              return { status: 201, body: { id: "9009" } };
            },
          });
          const adapter = yield* pinterestAdapter(settings).pipe(
            Effect.provide([http.layer, manyFiles().layer, MemoryCallNotes]),
          );
          if (adapter.signIn._tag !== "Redirect")
            return assert.fail("Pinterest signs in on a page");
          const started = yield* adapter.signIn.start({
            state: "synthetic-state",
            redirectUri,
            server: null,
          });
          const { code } = pinterest.approve(started.url);
          const [reached] = yield* adapter.signIn.complete({
            code,
            redirectUri,
            kept: started.kept,
            server: null,
          });
          if (reached === undefined) return assert.fail("one account reached");
          const call = yield* callOf(reached.secret, `key-redirect-${status}`, {
            options: onBoard,
          });
          const outcome = yield* adapter.publish(call).pipe(Effect.result);
          assert.isFalse(outcome._tag === "Success" && outcome.success._tag === "Live");
          assert.deepStrictEqual(elsewhere, []);
        }),
    );
  }

  it.effect("deletes a Pin, and one already gone is alreadyGone", () =>
    Effect.gen(function* () {
      const { adapter, reached } = yield* setUp;
      const call = yield* callOf(reached.secret, "key-delete", { options: onBoard });
      const live = yield* adapter.publish(call);
      if (live._tag !== "Live" || adapter.remove === undefined) return assert.fail("live");
      const change = {
        grant: grantOf(reached),
        platformPostId: live.platformPostId,
        resumed: false,
      };
      const firstRemove = yield* adapter.remove(change);
      assert.deepStrictEqual(firstRemove, { alreadyGone: false });
      const secondRemove = yield* adapter.remove(change);
      assert.deepStrictEqual(secondRemove, { alreadyGone: true });
    }),
  );

  it.effect(
    "a refused token is the token's; the continuous refresh rotates it, and the spent one is refused",
    () =>
      Effect.gen(function* () {
        const { pinterest, adapter, reached } = yield* setUp;
        pinterest.expire();
        const expiredCall = yield* callOf(reached.secret, "key-expired", { options: onBoard });
        const expiredFailure = yield* adapter.publish(expiredCall).pipe(Effect.flip);
        assert.strictEqual(expiredFailure._tag, "TokenRefused");
        if (adapter.renew === undefined) return assert.fail("Pinterest renews");
        const renewed = yield* adapter.renew(grantOf(reached));
        const renewedCall = yield* callOf(renewed.secret, "key-renewed", { options: onBoard });
        const renewedOutcome = yield* adapter.publish(renewedCall);
        assert.strictEqual(renewedOutcome._tag, "Live");
        assert.strictEqual(
          (yield* adapter.renew(grantOf(reached)).pipe(Effect.flip))._tag,
          "TokenRefused",
        );
      }),
  );

  it.effect("reads a Pin's analytics and the account's counters; a Pin gone is missing", () =>
    Effect.gen(function* () {
      const { http, adapter, metrics, reached } = yield* setUp;
      const call = yield* callOf(reached.secret, "key-metrics", { options: onBoard });
      const live = yield* adapter.publish(call);
      if (live._tag !== "Live") return assert.fail("live");
      const read = { socialAccountId, secret: reached.secret, scopes: reached.scopes };
      const counted = yield* metrics.post({ ...read, platformPostId: live.platformPostId });
      assert.deepStrictEqual(counted, {
        _tag: "Counted",
        metrics: {
          likes: 11,
          comments: 2,
          shares: 6,
          quotes: null,
          impressions: 410,
          clicks: null,
          reach: null,
          saves: 6,
          views: null,
        },
      });
      const missing = yield* metrics.post({ ...read, platformPostId: "123" });
      assert.deepStrictEqual(missing, {
        _tag: "Missing",
      });
      // No answer says nothing of the Pin: the read is put off, never failed.
      yield* http.next(api, (request) => request.path.endsWith("/analytics"), "loseAnswer");
      assert.strictEqual(
        (yield* metrics.post({ ...read, platformPostId: live.platformPostId }).pipe(Effect.flip))
          ._tag,
        "PutOff",
      );
      assert.deepStrictEqual((yield* metrics.socialAccount(read)).counters, {
        followers: 321,
        following: 12,
        posts: 45,
      });
    }),
  );

  it.effect("lists the boards page by page, and a board's sections that have an id", () =>
    Effect.gen(function* () {
      const { lookups, reached } = yield* setUp;
      const first = yield* lookups.boards(grantOf(reached), null);
      assert.deepStrictEqual(first, {
        items: [{ id: "1001", name: "Synthetic board", privacy: "PUBLIC" }],
        next: "synthetic-next",
      });
      const second = yield* lookups.boards(grantOf(reached), first.next);
      assert.deepStrictEqual(second.next, null);
      assert.strictEqual(
        (yield* lookups.boards(grantOf(reached), "made-up").pipe(Effect.flip))._tag,
        "ContentRefused",
      );
      assert.deepStrictEqual((yield* lookups.sections(grantOf(reached), "1001", null)).items, [
        { id: "2001", name: "Synthetic section" },
      ]);
    }),
  );

  it.effect(
    "the adapter answers the composer's lookups: boards and sections, another platform's ask not at all",
    () =>
      Effect.gen(function* () {
        const { adapter, reached } = yield* setUp;
        const boards = yield* adapter.lookup(grantOf(reached), {
          _tag: "PinterestBoards",
          cursor: null,
        });
        assert.deepStrictEqual(boards, {
          _tag: "PinterestBoards",
          boards: [{ id: "1001", name: "Synthetic board", privacy: "PUBLIC" }],
          cursor: "synthetic-next",
        });
        const sections = yield* adapter.lookup(grantOf(reached), {
          _tag: "PinterestBoardSections",
          boardId: "1001",
          cursor: null,
        });
        assert.deepStrictEqual(sections, {
          _tag: "PinterestBoardSections",
          sections: [{ id: "2001", name: "Synthetic section" }],
          cursor: null,
        });
        const unsupported = yield* adapter.lookup(grantOf(reached), {
          _tag: "YouTubePlaylists",
          cursor: null,
        });
        assert.isUndefined(unsupported);
      }),
  );
});
