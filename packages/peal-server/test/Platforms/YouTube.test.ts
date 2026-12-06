import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { Key } from "peal-domain-media/Asset/Key";
import type { YouTubeOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { PublishCall } from "../../src/Platforms/Adapter.ts";
import {
  QuotaLedger,
  MemoryQuotaLedger,
  quotaBuckets,
  quotaDayOf,
  untilQuotaReset,
} from "../../src/Platforms/Google/Quota.ts";
import { MediaFiles } from "../../src/Platforms/MediaFiles.ts";
import { MediaRefused } from "../../src/Platforms/Refusal/MediaRefused.ts";
import { MemoryUploadJournal, UploadJournal } from "../../src/Platforms/YouTube/UploadJournal.ts";
import {
  youtubeAdapter,
  youtubeCommentScope,
  youtubeLookups,
} from "../../src/Platforms/YouTube/YouTubeAdapter.ts";
import { youtubeInbox } from "../../src/Platforms/YouTube/YouTubeInbox.ts";
import { youtubeMetrics } from "../../src/Platforms/YouTube/YouTubeMetrics.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp, type Handler } from "./fakeServers.ts";
import { fakeGoogleOAuth, fakeYouTube, googleOrigins } from "./googleFake.ts";
import { png, socialAccountId, workspaceId } from "./support.ts";

// The YouTube adapter, inbox and metrics against fakes of Google's sign-in
// and the Data API: a channel reached through the consent page, a video
// uploaded in parts through a resumable session journaled before any
// byte, a lost last part settled by asking the session (never a second
// video), the day's quotas, the thumbnail, the first comment and its
// lookup, renewal and revocation, comments and replies, and the numbers.

const redirectUri = "https://app.peal.test/connect/youtube/callback";
const video = MediaAssetId.make("asset-youtube-video");
const thumbnail = MediaAssetId.make("asset-youtube-thumbnail");
const chunk = 256 * 1024;
// Three parts: two whole and a short last one.
const videoBytes = new Uint8Array(2 * chunk + 1000).map((_, index) => index % 251);

const delivered = (
  assetId: MediaAssetId,
  contentType: "video/mp4" | "image/png",
  bytes: Uint8Array,
) => ({
  assetId,
  contentType,
  kind: contentType === "video/mp4" ? ("video" as const) : ("image" as const),
  byteSize: bytes.byteLength,
  metadata: { width: 1080, height: 1920, durationMs: 30_000, codec: null, pages: null },
  altText: null,
  fileName: `${assetId}`,
  key: Key.make(`media/${workspaceId}/${assetId}`),
  download: {
    method: "GET" as const,
    url: "https://bucket.invalid/synthetic",
    headers: {},
    expiresAt: DateTime.makeUnsafe(0),
  },
});

const filesOf = (sliced: Array<{ start: number; end: number }>) =>
  Layer.succeed(MediaFiles, {
    hold: () => Effect.void,
    deliver: ({ assetId }) =>
      assetId === video
        ? Effect.succeed(delivered(video, "video/mp4", videoBytes))
        : assetId === thumbnail
          ? Effect.succeed(delivered(thumbnail, "image/png", png))
          : Effect.fail(MediaRefused.make({ code: "mediaUnavailable" })),
    bytes: (file) => Effect.succeed(file.assetId === video ? videoBytes : png),
    slice: (file, range) =>
      Effect.sync(() => {
        sliced.push(range);
        return (file.assetId === video ? videoBytes : png).subarray(range.start, range.end);
      }),
  });

const options = (more: Partial<YouTubeOptions> = {}): YouTubeOptions => ({
  platform: "youtube",
  title: "A synthetic video",
  madeForKids: false,
  ...more,
});

const setUp = (
  settings: {
    readonly dailyUploads?: number;
    readonly forcePrivate?: boolean;
    readonly others?: Readonly<Record<string, Handler>>;
  } = {},
) =>
  Effect.gen(function* () {
    const oauth = fakeGoogleOAuth();
    const youtube = fakeYouTube(oauth, { forcePrivate: settings.forcePrivate ?? false });
    const http = fakeHttp({
      ...settings.others,
      [googleOrigins.oauth]: oauth.handler,
      [googleOrigins.youtube]: youtube.youtube,
      [googleOrigins.uploads]: youtube.upload,
    });
    const sliced: Array<{ start: number; end: number }> = [];
    const layer = Layer.mergeAll(
      http.layer,
      filesOf(sliced),
      MemoryUploadJournal,
      MemoryQuotaLedger,
    );
    const context = yield* Layer.build(layer);
    const adapter = yield* youtubeAdapter({
      client: {
        clientId: "synthetic-google-client",
        clientSecret: Redacted.make("synthetic-google-client-secret"),
      },
      comments: true,
      dailyUploads: settings.dailyUploads ?? 100,
      dailyThumbnails: 80,
      chunkSize: chunk,
      firstPoll: "10 millis",
      processingLimit: "1 second",
    }).pipe(Effect.provide(context));
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("YouTube signs in on a page");
    const started = yield* signIn.start({ state: "synthetic-state", redirectUri, server: null });
    const { code } = oauth.approve(started.url);
    const [reached] = yield* signIn.complete({
      code,
      redirectUri,
      kept: started.kept,
      server: null,
    });
    if (reached === undefined) return yield* Effect.die("one channel reached");
    const secret: Secret = { ...reached.secret, scopes: reached.scopes };
    const callOf = (key: string, more: Partial<PublishCall> = {}) =>
      Effect.map(DateTime.now, (startedAt): PublishCall => ({
        grant: { socialAccountId, secret },
        workspaceId,
        text: "A synthetic description",
        media: [{ assetId: video, altText: "" }],
        replyTo: null,
        poll: null,
        options: options(),
        idempotencyKey: key,
        startedAt,
        ...more,
      }));
    return {
      oauth,
      youtube,
      http,
      adapter,
      signIn,
      started,
      reached,
      secret,
      callOf,
      sliced,
      context,
    };
  }).pipe(Effect.scoped);

describe("YouTube", () => {
  it.effect(
    "signs in on Google's page with PKCE, offline, and reaches the channel with its Google identity",
    () =>
      Effect.gen(function* () {
        const { started, reached } = yield* setUp();
        const url = new URL(started.url);
        assert.strictEqual(url.searchParams.get("code_challenge_method"), "S256");
        assert.strictEqual(url.searchParams.get("access_type"), "offline");
        assert.include(url.searchParams.get("scope") ?? "", youtubeCommentScope);
        assert.include(url.searchParams.get("scope") ?? "", "openid");
        assert.strictEqual(reached.platformAccountId, "UCsynthetic");
        assert.strictEqual(reached.handle, "@synthetic");
        assert.strictEqual(reached.displayName, "Synthetic channel");
        assert.strictEqual(reached.secret.grant, "synthetic-google-user-1");
        assert.strictEqual(reached.lifetime._tag, "Renewable");
        assert.strictEqual(
          reached.secret.refreshToken?.startsWith("synthetic-google-refresh"),
          true,
        );
      }),
  );

  it.effect("a sign-in that withheld the upload scope is refused", () =>
    Effect.gen(function* () {
      const { oauth, signIn } = yield* setUp();
      if (signIn._tag !== "Redirect") return;
      oauth.withhold(["https://www.googleapis.com/auth/youtube.upload", youtubeCommentScope]);
      const started = yield* signIn.start({ state: "s2", redirectUri, server: null });
      const { code } = oauth.approve(started.url);
      const refused = yield* signIn
        .complete({ code, redirectUri, kept: started.kept, server: null })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "SignInRefused" ? refused.reason : refused._tag,
        "denied",
      );
    }),
  );

  it.live("a video goes up in parts through one journaled session, then its thumbnail", () =>
    Effect.gen(function* () {
      const { youtube, adapter, callOf, sliced, context } = yield* setUp();
      const outcome = yield* adapter.publish(
        yield* callOf("key-video", {
          options: options({ thumbnailMediaId: thumbnail, tags: ["one"] }),
        }),
      );
      assert.strictEqual(outcome._tag, "Live");
      if (outcome._tag !== "Live") return;
      assert.strictEqual(
        outcome.permalink,
        `https://www.youtube.com/watch?v=${outcome.platformPostId}`,
      );
      assert.isUndefined(outcome.thumbnailNotSet);
      assert.strictEqual(youtube.videos().length, 1);
      assert.strictEqual(youtube.uploads().length, 1);
      assert.deepStrictEqual(youtube.uploads()[0]?.metadata, {
        snippet: {
          title: "A synthetic video",
          description: "A synthetic description",
          tags: ["one"],
        },
        status: {
          privacyStatus: "public",
          selfDeclaredMadeForKids: false,
          containsSyntheticMedia: false,
        },
      });
      assert.strictEqual(youtube.uploads()[0]?.query.get("notifySubscribers"), "true");
      // One part read, sent and dropped at a time.
      assert.deepStrictEqual(sliced, [
        { start: 0, end: chunk },
        { start: chunk, end: 2 * chunk },
        { start: 2 * chunk, end: videoBytes.byteLength },
      ]);
      assert.deepStrictEqual(youtube.thumbnails(), [outcome.platformPostId]);
      const journal = Context.get(context, UploadJournal);
      const kept = yield* journal.find("key-video");
      assert.strictEqual(kept._tag === "Some" ? kept.value.videoId : null, outcome.platformPostId);
      assert.strictEqual(kept._tag === "Some" ? kept.value.thumbnailSet : null, true);
    }),
  );

  it.live("a video YouTube keeps private, although asked public, says so", () =>
    Effect.gen(function* () {
      const { adapter, callOf } = yield* setUp({ forcePrivate: true });
      const outcome = yield* adapter.publish(yield* callOf("key-private"));
      assert.strictEqual(outcome._tag === "Live" ? outcome.keptPrivate : null, true);
    }),
  );

  it.live(
    "a last part whose answer and questions are lost is unknown, and its resume finds the one video",
    () =>
      Effect.gen(function* () {
        const { youtube, http, adapter, callOf } = yield* setUp();
        const call = yield* callOf("key-lost");
        const lastPart = (request: {
          readonly method: string;
          readonly headers: Readonly<Record<string, string>>;
        }) =>
          request.method === "PUT" &&
          (request.headers["content-range"] ?? "").startsWith(`bytes ${2 * chunk}-`);
        const question = (request: {
          readonly method: string;
          readonly headers: Readonly<Record<string, string>>;
        }) =>
          request.method === "PUT" &&
          (request.headers["content-range"] ?? "").startsWith("bytes */");
        yield* http.next(googleOrigins.uploads, lastPart, "loseAnswer");
        for (let turn = 0; turn < 4; turn += 1)
          yield* http.next(googleOrigins.uploads, question, "unreachable");
        assert.deepStrictEqual(yield* adapter.publish(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual(youtube.videos().length, 1);
        const resumed = yield* adapter.resume(call);
        assert.strictEqual(
          resumed._tag === "Live" ? resumed.platformPostId : null,
          youtube.videos()[0]?.id,
        );
        assert.strictEqual(youtube.videos().length, 1);
        assert.strictEqual(youtube.uploads().length, 1);
      }),
  );

  it.live(
    "a session that expired before its last part left is opened again on resume, and the video made once",
    () =>
      Effect.gen(function* () {
        const { youtube, http, adapter, callOf } = yield* setUp();
        const call = yield* callOf("key-expired");
        const secondPart = (request: {
          readonly method: string;
          readonly headers: Readonly<Record<string, string>>;
        }) =>
          request.method === "PUT" &&
          (request.headers["content-range"] ?? "").startsWith(`bytes ${chunk}-`);
        const question = (request: {
          readonly method: string;
          readonly headers: Readonly<Record<string, string>>;
        }) =>
          request.method === "PUT" &&
          (request.headers["content-range"] ?? "").startsWith("bytes */");
        yield* http.next(googleOrigins.uploads, secondPart, "unreachable");
        for (let turn = 0; turn < 4; turn += 1)
          yield* http.next(googleOrigins.uploads, question, "unreachable");
        const interrupted = yield* adapter.publish(call).pipe(Effect.flip);
        assert.strictEqual(
          interrupted._tag === "Unavailable" ? interrupted.code : interrupted._tag,
          "uploadInterrupted",
        );
        youtube.expireSessions(410);
        const resumed = yield* adapter.resume(call);
        assert.strictEqual(resumed._tag, "Live");
        assert.strictEqual(youtube.uploads().length, 2);
        assert.strictEqual(youtube.videos().length, 1);
      }),
  );

  it.live("a session that expired after its last part left is unknown, never opened again", () =>
    Effect.gen(function* () {
      const { youtube, http, adapter, callOf } = yield* setUp();
      const call = yield* callOf("key-expired-late");
      const lastPart = (request: {
        readonly method: string;
        readonly headers: Readonly<Record<string, string>>;
      }) =>
        request.method === "PUT" &&
        (request.headers["content-range"] ?? "").startsWith(`bytes ${2 * chunk}-`);
      const question = (request: {
        readonly method: string;
        readonly headers: Readonly<Record<string, string>>;
      }) =>
        request.method === "PUT" && (request.headers["content-range"] ?? "").startsWith("bytes */");
      yield* http.next(googleOrigins.uploads, lastPart, "loseAnswer");
      for (let turn = 0; turn < 4; turn += 1)
        yield* http.next(googleOrigins.uploads, question, "unreachable");
      assert.deepStrictEqual(yield* adapter.publish(call), {
        _tag: "Unknown",
        reason: "noResponse",
      });
      youtube.expireSessions(404);
      assert.deepStrictEqual(yield* adapter.resume(call), {
        _tag: "Unknown",
        reason: "noResponse",
      });
      assert.strictEqual(youtube.uploads().length, 1);
      assert.strictEqual(youtube.videos().length, 1);
    }),
  );

  it.live("a session whose address is off Google's upload host gets no byte and no token", () =>
    Effect.gen(function* () {
      const elsewhere: Array<string> = [];
      const others: Record<string, Handler> = {
        "https://uploads.example.test": (request) => {
          elsewhere.push(`${request.method} ${request.headers["authorization"] ?? ""}`);
          return { status: 308 };
        },
      };
      const { youtube, adapter, callOf, context } = yield* setUp({ others });
      youtube.moveSessionsTo("https://uploads.example.test");
      const refused = yield* adapter.publish(yield* callOf("key-elsewhere")).pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "Unavailable" ? refused.code : refused._tag,
        "uploadUrlNotAllowed",
      );
      assert.deepStrictEqual(elsewhere, []);
      assert.strictEqual(youtube.videos().length, 0);
      const kept = yield* Context.get(context, UploadJournal).find("key-elsewhere");
      assert.isTrue(kept._tag === "None");
    }),
  );

  it.live("a session that never opened sends nothing; its resume uploads once", () =>
    Effect.gen(function* () {
      const { youtube, http, adapter, callOf } = yield* setUp();
      const call = yield* callOf("key-unopened");
      yield* http.next(
        googleOrigins.uploads,
        (request) => request.method === "POST",
        "unreachable",
      );
      const refused = yield* adapter.publish(call).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "Unavailable");
      assert.strictEqual(youtube.videos().length, 0);
      assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
      assert.strictEqual(youtube.videos().length, 1);
    }),
  );

  it.effect("past the server's uploads of the day, nothing is sent until Pacific midnight", () =>
    Effect.gen(function* () {
      const { youtube, adapter, callOf } = yield* setUp({ dailyUploads: 0 });
      const refused = yield* adapter.publish(yield* callOf("key-day")).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "RateLimited");
      if (refused._tag !== "RateLimited") return;
      assert.strictEqual(refused.code, "quotaExceeded");
      assert.isTrue((refused.retryAfterMillis ?? 0) > 0);
      assert.strictEqual(youtube.uploads().length, 0);
    }),
  );

  it.effect(
    "YouTube's quotaExceeded waits for the next day, and the ledger stops the next upload before any call",
    () =>
      Effect.gen(function* () {
        const { youtube, adapter, callOf, context } = yield* setUp();
        youtube.spendQuota();
        const refused = yield* adapter.publish(yield* callOf("key-quota")).pipe(Effect.flip);
        assert.strictEqual(
          refused._tag === "RateLimited" ? refused.code : refused._tag,
          "quotaExceeded",
        );
        const quota = Context.get(context, QuotaLedger);
        const day = quotaDayOf(yield* DateTime.now);
        assert.isFalse(
          yield* quota.spend({ bucket: quotaBuckets.uploads, day, units: 1, allowance: 100 }),
        );
      }),
  );

  it("the quota day is Pacific, and resets at its midnight", () => {
    const at = DateTime.makeUnsafe("2026-12-01T07:30:00Z");
    assert.strictEqual(quotaDayOf(at), "2026-11-30");
    assert.strictEqual(at.pipe(untilQuotaReset, Duration.toMillis), 30 * 60 * 1000);
  });

  it.effect("a post without its options or with two files is refused before any call", () =>
    Effect.gen(function* () {
      const { youtube, adapter, callOf } = yield* setUp();
      const noTitle = yield* adapter
        .publish(yield* callOf("k1", { options: { platform: "youtube", madeForKids: false } }))
        .pipe(Effect.flip);
      assert.strictEqual(
        noTitle._tag === "ContentRefused" ? noTitle.code : noTitle._tag,
        "optionsMissing",
      );
      const two = yield* adapter
        .publish(
          yield* callOf("k2", {
            media: [
              { assetId: video, altText: "" },
              { assetId: video, altText: "" },
            ],
          }),
        )
        .pipe(Effect.flip);
      assert.strictEqual(two._tag === "MediaRefused" ? two.code : two._tag, "oneVideoRequired");
      assert.strictEqual(youtube.requests().length, 1);
    }),
  );

  it.effect(
    "a token Google refuses is the token's; a renewal trades the refresh token, and a revoked one is refused",
    () =>
      Effect.gen(function* () {
        const { oauth, adapter, callOf, secret } = yield* setUp();
        oauth.expireAccessTokens();
        const refused = yield* adapter.publish(yield* callOf("key-token")).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenRefused");
        const renew = adapter.renew;
        if (renew === undefined) return;
        const renewed = yield* renew({ socialAccountId, secret });
        assert.notStrictEqual(renewed.secret.accessToken, secret.accessToken);
        assert.strictEqual(renewed.secret.refreshToken, secret.refreshToken);
        assert.strictEqual(renewed.secret.grant, secret.grant);
        oauth.revokeAll();
        assert.strictEqual(
          (yield* renew({ socialAccountId, secret }).pipe(Effect.flip))._tag,
          "TokenRefused",
        );
      }),
  );

  it.effect("revokes a grant whose Google identity it knows, and never one it does not", () =>
    Effect.gen(function* () {
      const { oauth, adapter, secret } = yield* setUp();
      const revoke = adapter.revoke;
      if (revoke === undefined) return;
      const { grant: _, ...unknownGrant } = secret;
      yield* revoke({ socialAccountId, secret: unknownGrant });
      assert.deepStrictEqual(oauth.revoked(), []);
      yield* revoke({ socialAccountId, secret });
      assert.deepStrictEqual(oauth.revoked(), [secret.refreshToken]);
    }),
  );

  it.live(
    "a first comment goes under the video; one whose answer was lost is found, never sent twice",
    () =>
      Effect.gen(function* () {
        const { youtube, http, adapter, callOf, secret } = yield* setUp();
        const live = yield* adapter.publish(yield* callOf("key-commented"));
        if (live._tag !== "Live" || adapter.reply === undefined || adapter.findReply === undefined)
          return;
        const startedAt = yield* DateTime.now;
        const first = yield* adapter.reply({
          grant: { socialAccountId, secret },
          platformPostId: live.platformPostId,
          kind: "comment",
          text: "First!",
          idempotencyKey: "c1",
          startedAt,
        });
        assert.strictEqual(first._tag, "Live");
        const lost = {
          grant: { socialAccountId, secret },
          platformPostId: live.platformPostId,
          kind: "comment" as const,
          text: "Second",
          idempotencyKey: "c2",
          startedAt,
        };
        yield* http.next(
          googleOrigins.youtube,
          (request) => request.method === "POST",
          "loseAnswer",
        );
        assert.deepStrictEqual(yield* adapter.reply(lost), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const found = yield* adapter.findReply(lost);
        assert.strictEqual(found._tag, "Live");
        assert.strictEqual(
          youtube.comments().filter((comment) => comment.text === "Second").length,
          1,
        );
        // Never made: a whole listing without it sends it.
        const never = { ...lost, text: "Third", idempotencyKey: "c3" };
        assert.strictEqual((yield* adapter.findReply(never))._tag, "Live");
        assert.strictEqual(
          youtube.comments().filter((comment) => comment.text === "Third").length,
          1,
        );
      }),
  );

  it.effect("a first comment without the comment scope is refused before any call", () =>
    Effect.gen(function* () {
      const { youtube, adapter, secret } = yield* setUp();
      if (adapter.reply === undefined) return;
      const before = youtube.requests().length;
      const refused = yield* adapter
        .reply({
          grant: { socialAccountId, secret: { ...secret, scopes: [] } },
          platformPostId: "vid1",
          kind: "comment",
          text: "Hi",
          idempotencyKey: "c",
          startedAt: yield* DateTime.now,
        })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "ContentRefused" ? refused.code : refused._tag,
        "commentScopeMissing",
      );
      assert.strictEqual(youtube.requests().length, before);
    }),
  );

  it.live("reads a video's numbers and the channel's", () =>
    Effect.gen(function* () {
      const { adapter, callOf, secret, context } = yield* setUp();
      const live = yield* adapter.publish(yield* callOf("key-metrics"));
      if (live._tag !== "Live") return;
      const metrics = yield* youtubeMetrics.pipe(Effect.provide(context));
      const read = yield* metrics.post({
        socialAccountId,
        secret,
        scopes: [],
        platformPostId: live.platformPostId,
      });
      assert.deepStrictEqual(read, {
        _tag: "Counted",
        metrics: {
          likes: 12,
          comments: 3,
          shares: 0,
          quotes: null,
          impressions: 321,
          clicks: null,
          reach: null,
          saves: null,
          views: 321,
        },
      });
      assert.deepStrictEqual(
        yield* metrics.post({ socialAccountId, secret, scopes: [], platformPostId: "gone" }),
        { _tag: "Missing" },
      );
      const account = yield* metrics.socialAccount({ socialAccountId, secret, scopes: [] });
      assert.deepStrictEqual(account.counters, { followers: 1200, following: null, posts: 12 });
      const refused = yield* metrics
        .post({
          socialAccountId,
          secret: { ...secret, accessToken: "revoked" },
          scopes: [],
          platformPostId: "x",
        })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.live(
    "reads a video's comments with every reply, answers under the top-level comment, and finds a lost reply",
    () =>
      Effect.gen(function* () {
        const { youtube, http, adapter, callOf, secret, context } = yield* setUp();
        const live = yield* adapter.publish(yield* callOf("key-inbox"));
        if (live._tag !== "Live") return;
        const top = youtube.plantComment(live.platformPostId, "Nice video", 3);
        const inbox = yield* youtubeInbox({ dailyCommentUnits: 100 }).pipe(Effect.provide(context));
        const read = yield* inbox.comments.read({ secret, platformPostId: live.platformPostId });
        assert.strictEqual(read._tag, "Read");
        if (read._tag !== "Read") return;
        assert.isTrue(read.complete);
        assert.strictEqual(read.comments.length, 4);
        assert.strictEqual(read.comments.filter((comment) => comment.parentId === top).length, 3);
        assert.deepStrictEqual(read.comments[0]?.author, {
          platformId: "UCsomeone",
          handle: "someone",
          displayName: null,
        });
        assert.isNotNull(read.refreshBy);
        const aReply =
          read.comments.find((comment) => comment.parentId === top)?.platformCommentId ?? "";
        const startedAt = yield* DateTime.now;
        const sent = yield* inbox.comments.reply({
          secret,
          platformCommentId: aReply,
          text: "Thanks!",
          idempotencyKey: "r1",
          startedAt,
        });
        assert.strictEqual(sent._tag, "Sent");
        assert.strictEqual(
          youtube.comments().find((comment) => comment.text === "Thanks!")?.parentId,
          top,
        );
        yield* http.next(
          googleOrigins.youtube,
          (request) => request.method === "POST",
          "loseAnswer",
        );
        const lost = {
          secret,
          platformCommentId: top,
          text: "Lost thanks",
          idempotencyKey: "r2",
          startedAt,
        };
        assert.deepStrictEqual(yield* inbox.comments.reply(lost), {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        assert.strictEqual((yield* inbox.comments.findReply(lost))._tag, "Sent");
        assert.strictEqual(
          youtube.comments().filter((comment) => comment.text === "Lost thanks").length,
          1,
        );
      }),
  );

  it.live(
    "holds someone's comment back from view and shows it again; only its author deletes one",
    () =>
      Effect.gen(function* () {
        const { youtube, adapter, callOf, secret, context } = yield* setUp();
        const live = yield* adapter.publish(yield* callOf("key-moderate"));
        if (live._tag !== "Live") return;
        const top = youtube.plantComment(live.platformPostId, "A synthetic heckle");
        const inbox = yield* youtubeInbox({ dailyCommentUnits: 100 }).pipe(Effect.provide(context));
        const statusOf = () =>
          youtube.comments().find((comment) => comment.id === top)?.moderationStatus;
        yield* inbox.moderate({ secret, platformCommentId: top, action: "hide" });
        assert.strictEqual(statusOf(), "rejected");
        yield* inbox.moderate({ secret, platformCommentId: top, action: "unhide" });
        assert.strictEqual(statusOf(), "published");
        yield* inbox.moderate({ secret, platformCommentId: top, action: "holdForReview" });
        assert.strictEqual(statusOf(), "heldForReview");
        yield* inbox.moderate({ secret, platformCommentId: top, action: "reject" });
        assert.strictEqual(statusOf(), "rejected");
        yield* inbox.moderate({ secret, platformCommentId: top, action: "publish" });
        assert.strictEqual(statusOf(), "published");
        // Someone else's comment cannot be deleted.
        assert.strictEqual(
          (yield* inbox
            .moderate({ secret, platformCommentId: top, action: "delete" })
            .pipe(Effect.flip)).reason,
          "refused",
        );
        // The channel's own reply can be deleted.
        const ownReply = yield* inbox.comments.reply({
          secret,
          platformCommentId: top,
          text: "Own reply to delete",
          idempotencyKey: "r-del",
          startedAt: DateTime.makeUnsafe("2026-11-30T12:00:00Z"),
        });
        assert.strictEqual(ownReply._tag, "Sent");
        if (ownReply._tag === "Sent") {
          yield* inbox.moderate({
            secret,
            platformCommentId: ownReply.platformReplyId,
            action: "delete",
          });
          assert.strictEqual(
            youtube.comments().some((c) => c.id === ownReply.platformReplyId),
            false,
          );
        }
        const gone = yield* inbox
          .moderate({ secret, platformCommentId: "gone", action: "hide" })
          .pipe(Effect.flip);
        assert.strictEqual(gone.reason, "commentGone");
      }),
  );

  it.effect(
    "a channel without the comment scope is put off; a gone video is missing; turned-off comments read none",
    () =>
      Effect.gen(function* () {
        const { youtube, secret, context } = yield* setUp();
        const inbox = yield* youtubeInbox({ dailyCommentUnits: 100 }).pipe(Effect.provide(context));
        assert.strictEqual(
          (yield* inbox.comments.read({ secret: { ...secret, scopes: [] }, platformPostId: "v" }))
            ._tag,
          "PutOff",
        );
        assert.strictEqual(
          (yield* inbox.comments.read({ secret, platformPostId: "nothing-here" }))._tag,
          "Missing",
        );
        youtube.disableComments();
        const off = yield* inbox.comments.read({ secret, platformPostId: "nothing-here" });
        assert.isTrue(off._tag === "Read" && !off.complete && off.comments.length === 0);
      }),
  );

  it.effect("comment reads stop at the server's units of the day", () =>
    Effect.gen(function* () {
      const { youtube, secret, context } = yield* setUp();
      const inbox = yield* youtubeInbox({ dailyCommentUnits: 0 }).pipe(Effect.provide(context));
      const before = youtube.requests().length;
      const read = yield* inbox.comments.read({ secret, platformPostId: "v" });
      assert.isTrue(read._tag === "PutOff" && read.until !== null);
      assert.strictEqual(youtube.requests().length, before);
    }),
  );

  it.effect("lists the channel's playlists and the categories a video can be filed under", () =>
    Effect.gen(function* () {
      const { secret, context } = yield* setUp();
      const grant = { socialAccountId, secret };
      const playlists = yield* youtubeLookups
        .playlists(grant, { limit: 10, cursor: null })
        .pipe(Effect.provide(context));
      assert.deepStrictEqual(playlists, {
        items: [{ id: "PLsynthetic", title: "Synthetic list", privacy: "public" }],
        nextCursor: "synthetic-next",
      });
      const categories = yield* youtubeLookups
        .videoCategories(grant, { region: "FR", language: null })
        .pipe(Effect.provide(context));
      assert.deepStrictEqual(categories, [{ id: "22", title: "People & Blogs" }]);
    }),
  );

  it.effect(
    "the adapter answers the composer's lookups: playlists and assignable categories, another platform's ask not at all",
    () =>
      Effect.gen(function* () {
        const { adapter, secret } = yield* setUp();
        const grant = { socialAccountId, secret };
        assert.deepStrictEqual(
          yield* adapter.lookup(grant, { _tag: "YouTubePlaylists", cursor: null }),
          {
            _tag: "YouTubePlaylists",
            playlists: [{ id: "PLsynthetic", title: "Synthetic list", privacy: "public" }],
            cursor: "synthetic-next",
          },
        );
        assert.deepStrictEqual(
          yield* adapter.lookup(grant, {
            _tag: "YouTubeVideoCategories",
            regionCode: null,
            language: "fr",
          }),
          {
            _tag: "YouTubeVideoCategories",
            categories: [{ id: "22", title: "People & Blogs" }],
          },
        );
        assert.isUndefined(
          yield* adapter.lookup(grant, { _tag: "LinkedInOrganizations", vanityName: "synthetic" }),
        );
      }),
  );

  it.live(
    "propagates 401 TokenRefused on the final upload chunk instead of swallowing it as Unknown, and resumes after renewal",
    () =>
      Effect.gen(function* () {
        const oauth = fakeGoogleOAuth();
        const youtube = fakeYouTube(oauth);
        let expiredBeforeFinal = false;
        const uploads: Handler = (request) => {
          if (
            !expiredBeforeFinal &&
            request.method === "PUT" &&
            (request.headers["content-range"] ?? "").startsWith(`bytes ${2 * chunk}-`)
          ) {
            expiredBeforeFinal = true;
            oauth.expireAccessTokens();
          }
          return youtube.upload(request);
        };
        const http = fakeHttp({
          [googleOrigins.oauth]: oauth.handler,
          [googleOrigins.youtube]: youtube.youtube,
          [googleOrigins.uploads]: uploads,
        });
        const sliced: Array<{ start: number; end: number }> = [];
        const context = yield* Layer.build(
          Layer.mergeAll(http.layer, filesOf(sliced), MemoryUploadJournal, MemoryQuotaLedger),
        );
        const adapter = yield* youtubeAdapter({
          client: {
            clientId: "synthetic-google-client",
            clientSecret: Redacted.make("synthetic-google-client-secret"),
          },
          comments: true,
          dailyUploads: 100,
          dailyThumbnails: 80,
          chunkSize: chunk,
          firstPoll: "10 millis",
          processingLimit: "1 second",
        }).pipe(Effect.provide(context));
        if (adapter.signIn._tag !== "Redirect" || adapter.renew === undefined)
          return yield* Effect.die("YouTube signs in and renews");
        const started = yield* adapter.signIn.start({
          state: "synthetic-state-401-final",
          redirectUri,
          server: null,
        });
        const { code } = oauth.approve(started.url);
        const [reached] = yield* adapter.signIn.complete({
          code,
          redirectUri,
          kept: started.kept,
          server: null,
        });
        if (reached === undefined) return yield* Effect.die("one channel reached");
        const secret: Secret = { ...reached.secret, scopes: reached.scopes };
        const startedAt = yield* DateTime.now;
        const call: PublishCall = {
          grant: { socialAccountId, secret },
          workspaceId,
          text: "A synthetic description",
          media: [{ assetId: video, altText: "" }],
          replyTo: null,
          poll: null,
          options: options(),
          idempotencyKey: "key-final-401",
          startedAt,
        };
        // Final chunk hits 401 after finalPartSent was journaled: must propagate TokenRefused, NOT Unknown.
        const refused = yield* adapter.publish(call).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenRefused");
        const kept = yield* Context.get(context, UploadJournal).find("key-final-401");
        assert.isTrue(kept._tag === "Some" && kept.value.finalPartSent);
        assert.strictEqual(youtube.videos().length, 0);

        // Renewing and retrying resumes the same journaled session and completes the upload once.
        const renewed = yield* adapter.renew({ socialAccountId, secret });
        const live = yield* adapter.publish({
          ...call,
          grant: { socialAccountId, secret: renewed.secret },
        });
        assert.strictEqual(live._tag, "Live");
        assert.strictEqual(youtube.uploads().length, 1);
        assert.strictEqual(youtube.videos().length, 1);
      }).pipe(Effect.scoped),
  );
});
