import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Key } from "peal-domain-media/Asset/Key";
import type { TikTokOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MemoryGate } from "peal-domain-social-accounts/Gate";
import type { File, PublishCall } from "../../src/Platforms/Adapter.ts";
import { CallNotes, MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { PlatformCalls, PlatformCallsLive } from "../../src/Platforms/Calls.ts";
import {
  MemoryOAuthAppsRows,
  OAuthAppsStore,
  OAuthAppsStoreLive,
} from "../../src/Platforms/Connect/OAuthAppsStore.ts";
import { MediaFiles } from "../../src/Platforms/MediaFiles.ts";
import { type NoAnswer, PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { MediaRefused } from "../../src/Platforms/Refusal/MediaRefused.ts";
import { adaptersOf } from "../../src/Platforms/Registry.ts";
import { renewAndSave } from "../../src/Platforms/Renewal.ts";
import { chunkPlanOf, isTikTok, tiktokAdapter } from "../../src/Platforms/TikTok/TikTokAdapter.ts";
import type { TikTokSettings } from "../../src/Platforms/TikTok/TikTokApi.ts";
import { tiktokMetrics } from "../../src/Platforms/TikTok/TikTokMetrics.ts";
import { tokenCipherOf } from "../../src/SocialAccounts/TokenCipher.ts";
import { MemoryTokenRows } from "../../src/SocialAccounts/TokenRows.ts";
import { type Secret, TokenVault, TokenVaultLive } from "../../src/SocialAccounts/TokenVault.ts";
import { connectedAccess, mockSocialAccountsClient, stubReceipt, stubView } from "../stubs.ts";
import { fakeHttp } from "./fakeServers.ts";
import { callOf, scripted, socialAccountId, workspaceId } from "./support.ts";
import {
  bigPostId,
  fakeTikTok,
  type TikTokFakeOptions,
  tiktokApi,
  withInt64s,
} from "./tiktokFake.ts";

// The TikTok adapter against a fake of TikTok's API: Login Kit's sign-in
// and rotating refresh, a video in chunks or pulled, photos pulled, the
// creator's settings read before every post, the post's status polled,
// resume from what the call noted, and the Display API's counts.

const redirectUri = "https://app.peal.test/connect/tiktok/callback";
const store = "https://media.peal.test";

const video = MediaAssetId.make("asset-tiktok-video");
const bigVideo = MediaAssetId.make("asset-tiktok-big-video");
const photo = MediaAssetId.make("asset-tiktok-photo");
const png = MediaAssetId.make("asset-tiktok-png");

const bytesOf = (size: number) => {
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) bytes[index] = index % 251;
  return bytes;
};
const held: Record<string, { readonly file: File; readonly bytes: Uint8Array }> = {};
const hold = (
  assetId: MediaAssetId,
  contentType: "video/mp4" | "image/jpeg" | "image/png",
  size: number,
  durationMs: number | null,
) => {
  const kind = contentType.startsWith("video/") ? ("video" as const) : ("image" as const);
  held[assetId] = {
    bytes: bytesOf(size),
    file: {
      assetId,
      contentType,
      kind,
      byteSize: size,
      metadata: {
        width: 1080,
        height: 1920,
        durationMs,
        codec: kind === "video" ? "h264" : null,
        pages: null,
      },
      altText: null,
      fileName: `${assetId}.bin`,
      key: Key.make(`media/${workspaceId}/${assetId}`),
      download: {
        method: "GET",
        url: `${store}/media/${assetId}?X-Amz-Signature=synthetic`,
        headers: {},
        expiresAt: DateTime.makeUnsafe(0),
      },
    },
  };
};
hold(video, "video/mp4", 4_000_000, 30_000);
hold(bigVideo, "video/mp4", 25_000_001, 30_000);
hold(photo, "image/jpeg", 2_000, null);
hold(png, "image/png", 2_000, null);

/** The media model's files as an adapter reads them, each slice counted. */
const slices: Array<{ readonly start: number; readonly end: number }> = [];
const Files = Layer.succeed(MediaFiles, {
  hold: () => Effect.void,
  deliver: ({ assetId }) => {
    const found = held[assetId];
    return found === undefined
      ? Effect.fail(MediaRefused.make({ code: "mediaUnavailable" }))
      : Effect.succeed(found.file);
  },
  bytes: (file) => Effect.succeed(held[file.assetId]?.bytes ?? new Uint8Array()),
  slice: (file, range) =>
    Effect.sync(() => {
      slices.push(range);
      return (held[file.assetId]?.bytes ?? new Uint8Array()).subarray(range.start, range.end);
    }),
});

const settingsOf = (pullFrom: string | null): TikTokSettings => ({
  clientKey: "synthetic-client-key",
  clientSecret: Redacted.make("synthetic-client-secret"),
  api: new URL(tiktokApi),
  authorization: new URL("https://www.tiktok.com/v2/auth/authorize/"),
  pullFrom: pullFrom === null ? Option.none() : Option.some(new URL(pullFrom)),
  timing: {
    firstPoll: Duration.millis(1),
    longestPoll: Duration.millis(4),
    processingLimit: Duration.millis(120),
    idWait: Duration.millis(20),
    chunkPause: Duration.millis(1),
  },
});

const optionsOf = (chosen: Partial<TikTokOptions> = {}): TikTokOptions => ({
  platform: "tiktok",
  privacyLevel: "PUBLIC_TO_EVERYONE",
  ...chosen,
});

/** The adapter over a fresh fake, signed in; `body` runs with the notes it keeps. */
const withTikTok = <A, E>(
  options: { readonly fake?: TikTokFakeOptions; readonly pullFrom?: string | null },
  body: (context: {
    readonly fake: ReturnType<typeof fakeTikTok>;
    readonly http: ReturnType<typeof fakeHttp>;
    readonly api: ReturnType<typeof scripted>;
    readonly adapter: Effect.Success<ReturnType<typeof tiktokAdapter>>;
    readonly secret: Secret;
    readonly call: (key: string, overrides?: Partial<PublishCall>) => Effect.Effect<PublishCall>;
  }) => Effect.Effect<A, E, CallNotes | MediaFiles | PlatformHttp>,
) => {
  const fake = fakeTikTok(options.fake);
  const api = scripted(fake.servers[tiktokApi]);
  const http = fakeHttp({ ...fake.servers, [tiktokApi]: api.handler });
  return Effect.gen(function* () {
    const adapter = yield* tiktokAdapter(settingsOf(options.pullFrom ?? null));
    if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("TikTok signs in on a page");
    const [reached] = yield* adapter.signIn.complete({
      code: "synthetic-code",
      redirectUri,
      kept: "",
      server: null,
    });
    if (reached === undefined) return yield* Effect.die("one creator reached");
    const secret = reached.secret;
    const call = (key: string, overrides: Partial<PublishCall> = {}) =>
      callOf(secret, key, {
        media: [{ assetId: video, altText: "" }],
        options: optionsOf(),
        ...overrides,
      });
    return yield* body({ fake, api, http, adapter, secret, call });
  }).pipe(Effect.provide([withInt64s(http.layer), Files, MemoryCallNotes]));
};

describe("TikTok", () => {
  it("cuts a video in 10 MB chunks, the last one taking the rest", () => {
    assert.deepStrictEqual(chunkPlanOf(4_000_000), {
      chunkSize: 4_000_000,
      count: 1,
      lastSize: 4_000_000,
    });
    assert.deepStrictEqual(chunkPlanOf(25_000_001), {
      chunkSize: 10_000_000,
      count: 2,
      lastSize: 15_000_001,
    });
  });

  it.effect(
    "sends the creator to Login Kit's page and connects them by open_id, with a renewable token",
    () =>
      withTikTok({}, ({ adapter, secret }) =>
        Effect.gen(function* () {
          if (adapter.signIn._tag !== "Redirect") return assert.fail("a page");
          const started = yield* adapter.signIn.start({
            state: "synthetic-state",
            redirectUri,
            server: null,
          });
          const url = new URL(started.url);
          assert.strictEqual(url.searchParams.get("client_key"), "synthetic-client-key");
          assert.strictEqual(
            url.searchParams.get("scope"),
            "user.info.basic,user.info.profile,video.publish,video.list",
          );
          assert.strictEqual(url.searchParams.get("disable_auto_auth"), "1");
          assert.strictEqual(started.kept, "");
          const [reached] = yield* adapter.signIn.complete({
            code: "synthetic-code",
            redirectUri,
            kept: "",
            server: null,
          });
          assert.strictEqual(reached?.platformAccountId, "synthetic-open-id");
          assert.strictEqual(reached?.handle, "@synthetic.creator");
          assert.strictEqual(reached?.lifetime._tag, "Renewable");
          assert.include(reached?.scopes ?? [], "video.publish");
          assert.strictEqual(secret.account?.id, "synthetic-open-id");
        }),
      ),
  );

  it.effect("takes an OAuth error TikTok answers in a 200 as the creator refusing", () =>
    withTikTok({}, ({ adapter }) =>
      Effect.gen(function* () {
        if (adapter.signIn._tag !== "Redirect") return assert.fail("a page");
        const refused = yield* adapter.signIn
          .complete({ code: "not-the-code", redirectUri, kept: "", server: null })
          .pipe(Effect.flip);
        assert.deepStrictEqual(
          refused._tag === "SignInRefused" ? refused.reason : refused._tag,
          "denied",
        );
      }),
    ),
  );

  it.effect(
    "a renewal answered by something else than TikTok's OAuth refusal keeps the token; a 400 or 401 is the token's",
    () =>
      withTikTok({}, ({ api, adapter, secret }) =>
        Effect.gen(function* () {
          api.answerNext(
            (request) => request.path === "/v2/oauth/token/",
            { status: 403, text: "<html>synthetic</html>" },
            { status: 404 },
            { status: 400 },
            { status: 401 },
          );
          const answers: Array<string> = [];
          for (let attempt = 0; attempt < 4; attempt += 1) {
            answers.push(
              (yield* adapter.renew!({ socialAccountId, secret }).pipe(Effect.flip))._tag,
            );
          }
          assert.deepStrictEqual(answers, [
            "Unavailable",
            "Unavailable",
            "TokenRefused",
            "TokenRefused",
          ]);
        }),
      ),
  );

  it.effect(
    "renews with the refresh token once: TikTok rotates it, and the spent one is the token's refusal",
    () =>
      withTikTok({}, ({ adapter, secret }) =>
        Effect.gen(function* () {
          const grant = { socialAccountId, secret };
          const renewed = yield* adapter.renew!(grant);
          assert.notStrictEqual(renewed.secret.refreshToken, secret.refreshToken);
          assert.strictEqual(renewed.secret.account?.id, "synthetic-open-id");
          const again = yield* adapter.renew!(grant).pipe(Effect.flip);
          assert.strictEqual(again._tag, "TokenRefused");
          yield* adapter.revoke!({ socialAccountId, secret: renewed.secret });
        }),
      ),
  );

  it.live(
    "uploads a video in one chunk with the creator's choices, interactions off unless turned on, and finds its public id",
    () =>
      withTikTok({ fake: { pollsBeforeDone: 2 } }, ({ fake, adapter, call }) =>
        Effect.gen(function* () {
          const publishCall = yield* call("key-video", {
            options: optionsOf({ disableComment: false, aiGenerated: true }),
          });
          const outcome = yield* adapter.publish(publishCall);
          assert.deepStrictEqual(outcome, {
            _tag: "Live",
            platformPostId: bigPostId,
            permalink: `https://www.tiktok.com/@synthetic.creator/video/${bigPostId}`,
          });
          const [post] = fake.posts();
          assert.strictEqual(post?.source, "FILE_UPLOAD");
          const info = post?.body["post_info"] as Schema.JsonObject;
          assert.strictEqual(info["privacy_level"], "PUBLIC_TO_EVERYONE");
          assert.strictEqual(info["disable_comment"], false);
          // The creator turned Duets off: off whatever the options say.
          assert.strictEqual(info["disable_duet"], true);
          assert.strictEqual(info["disable_stitch"], true);
          assert.strictEqual(info["is_aigc"], true);
          assert.strictEqual(
            info["title"],
            "Hello from a synthetic test #peal https://peal.example",
          );
          assert.deepStrictEqual(post?.received, [{ first: 0, last: 3_999_999, size: 4_000_000 }]);
        }),
      ),
  );

  it.live("uploads a larger video in 10 MB chunks, in order, one slice of the file at a time", () =>
    withTikTok({}, ({ fake, adapter, call }) =>
      Effect.gen(function* () {
        slices.length = 0;
        const publishCall = yield* call("key-big", { media: [{ assetId: bigVideo, altText: "" }] });
        const outcome = yield* adapter.publish(publishCall);
        assert.strictEqual(outcome._tag, "Live");
        const sourceInfo = fake.posts()[0]?.body["source_info"] as Schema.JsonObject;
        assert.deepStrictEqual(sourceInfo, {
          source: "FILE_UPLOAD",
          video_size: 25_000_001,
          chunk_size: 10_000_000,
          total_chunk_count: 2,
        });
        assert.deepStrictEqual(fake.posts()[0]?.received, [
          { first: 0, last: 9_999_999, size: 25_000_001 },
          { first: 10_000_000, last: 25_000_000, size: 25_000_001 },
        ]);
        assert.deepStrictEqual(slices, [
          { start: 0, end: 10_000_000 },
          { start: 10_000_000, end: 25_000_001 },
        ]);
      }),
    ),
  );

  it.live("has TikTok pull a video the store serves under the verified prefix", () =>
    withTikTok({ pullFrom: `${store}/media/` }, ({ fake, adapter, call }) =>
      Effect.gen(function* () {
        const publishCall = yield* call("key-pull");
        const outcome = yield* adapter.publish(publishCall);
        assert.strictEqual(outcome._tag, "Live");
        const [post] = fake.posts();
        assert.strictEqual(post?.source, "PULL_FROM_URL");
        assert.deepStrictEqual(post?.body["source_info"], {
          source: "PULL_FROM_URL",
          video_url: `${store}/media/${video}?X-Amz-Signature=synthetic`,
        });
        assert.deepStrictEqual(post?.received, []);
      }),
    ),
  );

  it.live(
    "posts photos TikTok pulls, the text as their description, with their title and cover",
    () =>
      withTikTok({ pullFrom: `${store}/` }, ({ fake, adapter, call }) =>
        Effect.gen(function* () {
          const publishCall = yield* call("key-photos", {
            media: [
              { assetId: photo, altText: "" },
              { assetId: photo, altText: "" },
            ],
            options: optionsOf({
              photoTitle: "A synthetic title",
              photoCoverIndex: 1,
              autoAddMusic: true,
            }),
          });
          const outcome = yield* adapter.publish(publishCall);
          assert.strictEqual(
            outcome._tag === "Live" ? outcome.permalink : null,
            `https://www.tiktok.com/@synthetic.creator/photo/${bigPostId}`,
          );
          const body = fake.posts()[0]?.body as {
            readonly media_type?: string;
            readonly post_info?: {
              readonly description?: string;
              readonly title?: string;
              readonly auto_add_music?: boolean;
            };
            readonly source_info?: {
              readonly photo_cover_index?: number;
              readonly photo_images?: ReadonlyArray<string>;
            };
          };
          assert.strictEqual(body.media_type, "PHOTO");
          assert.strictEqual(
            body.post_info?.description,
            "Hello from a synthetic test #peal https://peal.example",
          );
          assert.strictEqual(body.post_info?.title, "A synthetic title");
          assert.strictEqual(body.post_info?.auto_add_music, true);
          assert.strictEqual(body.source_info?.photo_cover_index, 1);
          assert.lengthOf(body.source_info?.photo_images ?? [], 2);
        }),
      ),
  );

  it.effect(
    "refuses photos without a verified prefix, a PNG, or a video beside photos, before any post",
    () =>
      withTikTok({}, ({ fake, adapter, call }) =>
        Effect.gen(function* () {
          const unverifiedCall = yield* call("key-unverified", {
            media: [{ assetId: photo, altText: "" }],
          });
          const unverified = yield* adapter.publish(unverifiedCall).pipe(Effect.flip);
          assert.strictEqual(
            unverified._tag === "ContentRefused" ? unverified.code : null,
            "url_ownership_unverified",
          );
          const pngCall = yield* call("key-png", { media: [{ assetId: png, altText: "" }] });
          const notTaken = yield* adapter.publish(pngCall).pipe(Effect.flip);
          assert.strictEqual(
            notTaken._tag === "MediaRefused" ? notTaken.code : null,
            "file_format_check_failed",
          );
          const mixedCall = yield* call("key-mixed", {
            media: [
              { assetId: video, altText: "" },
              { assetId: photo, altText: "" },
            ],
          });
          const mixed = yield* adapter.publish(mixedCall).pipe(Effect.flip);
          assert.strictEqual(mixed._tag === "MediaRefused" ? mixed.code : null, "mixedMedia");
          assert.lengthOf(fake.posts(), 0);
        }),
      ),
  );

  it.effect(
    "refuses what the creator's settings forbid now: an audience not offered, a video too long, options missing",
    () =>
      withTikTok(
        { fake: { privacyLevels: ["SELF_ONLY"], maxVideoSeconds: 10 } },
        ({ fake, adapter, call }) =>
          Effect.gen(function* () {
            const audienceCall = yield* call("key-audience");
            const audience = yield* adapter.publish(audienceCall).pipe(Effect.flip);
            assert.strictEqual(
              audience._tag === "ContentRefused" ? audience.code : null,
              "privacy_level_option_mismatch",
            );
            const longCall = yield* call("key-long", {
              options: optionsOf({ privacyLevel: "SELF_ONLY" }),
            });
            const tooLong = yield* adapter.publish(longCall).pipe(Effect.flip);
            assert.strictEqual(
              tooLong._tag === "MediaRefused" ? tooLong.code : null,
              "duration_check_failed",
            );
            const missingOptionsCall = yield* call("key-none", { options: null });
            const none = yield* adapter.publish(missingOptionsCall).pipe(Effect.flip);
            assert.strictEqual(none._tag === "ContentRefused" ? none.code : null, "optionsMissing");
            assert.lengthOf(fake.posts(), 0);
          }),
      ),
  );

  it.effect(
    "waits an hour for a creator whose posts of the day are spent, and refuses a banned one",
    () =>
      Effect.gen(function* () {
        yield* withTikTok(
          { fake: { creatorCode: "spam_risk_too_many_posts" } },
          ({ adapter, call }) =>
            Effect.gen(function* () {
              const cappedCall = yield* call("key-capped");
              const limited = yield* adapter.publish(cappedCall).pipe(Effect.flip);
              assert.strictEqual(
                limited._tag === "RateLimited" ? limited.retryAfterMillis : null,
                3_600_000,
              );
            }),
        );
        yield* withTikTok(
          { fake: { creatorCode: "spam_risk_user_banned_from_posting" } },
          ({ adapter, call }) =>
            Effect.gen(function* () {
              const bannedCall = yield* call("key-banned");
              const banned = yield* adapter.publish(bannedCall).pipe(Effect.flip);
              assert.strictEqual(
                banned._tag === "ContentRefused" ? banned.code : null,
                "spam_risk_user_banned_from_posting",
              );
            }),
        );
      }),
  );

  it.live("fails as TikTok's processing does, by its reason", () =>
    withTikTok({ fake: { failReason: "frame_rate_check_failed" } }, ({ adapter, call }) =>
      Effect.gen(function* () {
        const failedCall = yield* call("key-failed");
        const refused = yield* adapter.publish(failedCall).pipe(Effect.flip);
        assert.strictEqual(
          refused._tag === "MediaRefused" ? refused.code : null,
          "frame_rate_check_failed",
        );
      }),
    ),
  );

  it.live(
    "a processing TikTok failed for a reason that passes is published anew on resume, never read again",
    () =>
      withTikTok({ fake: { failReason: "internal" } }, ({ fake, adapter, call }) =>
        Effect.gen(function* () {
          const publishCall = yield* call("key-failed-passing");
          const first = yield* adapter.publish(publishCall).pipe(Effect.flip);
          assert.strictEqual(first._tag === "Unavailable" ? first.code : null, "internal");
          // Nothing went live: the resume sends the post again, as a new publish_id.
          yield* adapter.resume(publishCall).pipe(Effect.flip);
          assert.strictEqual(fake.posts().length, 2);
        }),
      ),
  );

  it.live("publishes a post only its creator sees under its publish_id, without an address", () =>
    withTikTok({ fake: { noPublicId: true } }, ({ fake, adapter, call }) =>
      Effect.gen(function* () {
        const privateCall = yield* call("key-private", {
          options: optionsOf({ privacyLevel: "SELF_ONLY" }),
        });
        const outcome = yield* adapter.publish(privateCall);
        assert.deepStrictEqual(outcome, {
          _tag: "Live",
          platformPostId: fake.posts()[0]?.publishId ?? "",
          permalink: null,
        });
      }),
    ),
  );

  it.live("a pull whose answer was lost is unknown, and resuming it never sends it again", () =>
    withTikTok({ pullFrom: `${store}/` }, ({ fake, http, adapter, call }) =>
      Effect.gen(function* () {
        const sent = yield* call("key-lost-pull");
        yield* http.next(
          tiktokApi,
          (request) => request.path === "/v2/post/publish/video/init/",
          "loseAnswer",
        );
        const published = yield* adapter.publish(sent);
        assert.deepStrictEqual(published, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const resumed = yield* adapter.resume(sent);
        assert.deepStrictEqual(resumed, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.lengthOf(fake.posts(), 1);
      }),
    ),
  );

  it.live(
    "a post still processing past the limit is unknown, and resuming it finds the post its last chunk made",
    () =>
      withTikTok({ fake: { pollsBeforeDone: 1_000 } }, ({ fake, adapter, call }) =>
        Effect.gen(function* () {
          const sent = yield* call("key-slow");
          const published = yield* adapter.publish(sent);
          assert.deepStrictEqual(published, {
            _tag: "Unknown",
            reason: "stillProcessing",
          });
          const [post] = fake.posts();
          if (post === undefined) return assert.fail("one post");
          post.polls = 2_000;
          const resumed = yield* adapter.resume(sent);
          assert.strictEqual(resumed._tag === "Live" ? resumed.platformPostId : null, bigPostId);
          assert.lengthOf(fake.posts(), 1);
          assert.lengthOf(post.received, 1);
        }),
      ),
  );

  it.live(
    "resumes a call that noted nothing by publishing, and one whose last chunk never went by starting over",
    () =>
      withTikTok({}, ({ fake, adapter, call }) =>
        Effect.gen(function* () {
          const unnotedCall = yield* call("key-nothing");
          const unnotedOutcome = yield* adapter.resume(unnotedCall);
          assert.strictEqual(unnotedOutcome._tag, "Live");
          const notes = yield* CallNotes;
          yield* notes.note(
            "key-uploading",
            JSON.stringify({ _tag: "uploading", publishId: "v_pub_synthetic~0" }),
          );
          const uploadingCall = yield* call("key-uploading");
          const uploadingOutcome = yield* adapter.resume(uploadingCall);
          assert.strictEqual(uploadingOutcome._tag, "Live");
          assert.lengthOf(fake.posts(), 2);
        }),
      ),
  );

  it.live("sends the last chunk again when TikTok did not answer it, then reads its status", () =>
    withTikTok({}, ({ fake, http, adapter, call }) =>
      Effect.gen(function* () {
        yield* http.next("https://open-upload.tiktokapis.com", () => true, "unreachable");
        const retryCall = yield* call("key-chunk-again");
        const outcome = yield* adapter.publish(retryCall);
        assert.strictEqual(outcome._tag, "Live");
        assert.lengthOf(fake.posts()[0]?.received ?? [], 1);
      }),
    ),
  );

  it.live(
    "an upload's init TikTok never answered is unavailable, nothing going live; a refused token is the token's",
    () =>
      withTikTok({}, ({ fake, http, adapter, call }) =>
        Effect.gen(function* () {
          yield* http.next(
            tiktokApi,
            (request) => request.path === "/v2/post/publish/video/init/",
            "unreachable",
          );
          const unansweredCall = yield* call("key-unanswered");
          const unanswered = yield* adapter.publish(unansweredCall).pipe(Effect.flip);
          assert.strictEqual(unanswered._tag, "Unavailable");
          const retriedCall = yield* call("key-unanswered");
          const retriedOutcome = yield* adapter.publish(retriedCall);
          assert.strictEqual(retriedOutcome._tag, "Live");
          fake.revoke();
          const revokedCall = yield* call("key-revoked");
          const refused = yield* adapter.publish(revokedCall).pipe(Effect.flip);
          assert.strictEqual(refused._tag, "TokenRefused");
          assert.lengthOf(fake.posts(), 1);
        }),
      ),
  );

  it.effect("reads the creator for the composer", () =>
    withTikTok({}, ({ adapter, secret }) =>
      Effect.gen(function* () {
        if (!isTikTok(adapter)) return assert.fail("TikTok's adapter reads the creator");
        assert.isFalse(adapter.takesPhotos);
        const posting = yield* adapter.creator({ socialAccountId, secret });
        assert.deepStrictEqual(posting, {
          _tag: "ready",
          creator: {
            avatarUrl: "https://avatar.tiktok.test/synthetic.jpg",
            commentDisabled: false,
            duetDisabled: true,
            stitchDisabled: false,
            maxVideoDurationMs: 600_000,
            nickname: "Synthetic Creator",
            privacyLevels: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
            username: "synthetic.creator",
          },
        });
      }),
    ),
  );

  it.effect(
    "reads a public video's counts, misses a private one's, and the creator's counters with the stats scope",
    () =>
      withTikTok({}, ({ secret }) =>
        Effect.gen(function* () {
          const reader = yield* tiktokMetrics(settingsOf(null));
          const scopes = ["video.publish", "video.list", "user.info.stats"];
          const publicMetrics = yield* reader.post({
            socialAccountId,
            secret,
            scopes,
            platformPostId: bigPostId,
          });
          assert.deepStrictEqual(publicMetrics, {
            _tag: "Counted",
            metrics: {
              likes: 9,
              comments: 2,
              shares: 1,
              quotes: null,
              impressions: 300,
              clicks: null,
              reach: null,
              saves: null,
              views: 300,
            },
          });
          const privateMetrics = yield* reader.post({
            socialAccountId,
            secret,
            scopes,
            platformPostId: "v_pub_synthetic~1",
          });
          assert.deepStrictEqual(privateMetrics, { _tag: "Missing" });
          const paused = yield* reader
            .post({ socialAccountId, secret, scopes: ["video.publish"], platformPostId: bigPostId })
            .pipe(Effect.flip);
          assert.strictEqual(paused._tag === "Unreadable" ? paused.reason : null, "paused");
          const accountMetrics = yield* reader.socialAccount({ socialAccountId, secret, scopes });
          assert.deepStrictEqual(accountMetrics, {
            counters: { followers: 120, following: 7, posts: 3 },
            days: [],
          });
          const refused = yield* reader
            .post({
              socialAccountId,
              secret: { ...secret, accessToken: "revoked" },
              scopes,
              platformPostId: bigPostId,
            })
            .pipe(Effect.flip);
          assert.strictEqual(refused._tag, "TokenRefused");
        }),
      ),
  );

  it.live(
    "lookAt propagates 401 TokenRefused during status polling instead of looping as processing, and resumes after renewal",
    () =>
      withTikTok({ fake: { pollsBeforeDone: 1_000 } }, ({ fake, adapter, secret, call }) =>
        Effect.gen(function* () {
          const sent = yield* call("key-lookat-401");
          const published = yield* adapter.publish(sent);
          assert.deepStrictEqual(published, {
            _tag: "Unknown",
            reason: "stillProcessing",
          });
          const [post] = fake.posts();
          if (post === undefined) return assert.fail("one post");
          post.polls = 2_000;
          // Access token expires/revokes while status polling resumes: must fail TokenRefused, not Unknown.
          const refused = yield* adapter
            .resume({
              ...sent,
              grant: { socialAccountId, secret: { ...secret, accessToken: "expired-token" } },
            })
            .pipe(Effect.flip);
          assert.strictEqual(refused._tag, "TokenRefused");

          // Renewing and resuming finds the published post without creating a second one.
          const renewed = yield* adapter.renew!({ socialAccountId, secret });
          const live = yield* adapter.resume({
            ...sent,
            grant: { socialAccountId, secret: renewed.secret },
          });
          assert.strictEqual(live._tag === "Live" ? live.platformPostId : null, bigPostId);
          assert.lengthOf(fake.posts(), 1);
        }),
      ),
  );

  it.live(
    "a pre-send pull failure (unsent or 429) clears the pulling note so resume publishes instead of sticking in Unknown",
    () =>
      Effect.gen(function* () {
        // Case 1: HTTP 429 on PULL_FROM_URL init
        yield* withTikTok({ pullFrom: `${store}/` }, ({ fake, api, adapter, call }) =>
          Effect.gen(function* () {
            const sent = yield* call("key-pull-429");
            api.answerNext((request) => request.path === "/v2/post/publish/video/init/", {
              status: 429,
              body: { error: { code: "rate_limit_exceeded", message: "synthetic" } },
            });
            const limited = yield* adapter.publish(sent).pipe(Effect.flip);
            assert.strictEqual(limited._tag, "RateLimited");
            assert.lengthOf(fake.posts(), 0);
            const resumed = yield* adapter.resume(sent);
            assert.strictEqual(resumed._tag, "Live");
            assert.lengthOf(fake.posts(), 1);
          }),
        );

        // Case 2: NoAnswer with sent: "unsent" on PULL_FROM_URL init
        const fake = fakeTikTok();
        const base = fakeHttp(fake.servers);
        let failInitUnsent = true;
        const wrappedHttp = Layer.effect(
          PlatformHttp,
          Effect.gen(function* () {
            const inner = yield* PlatformHttp;

            return PlatformHttp.of({
              send: (request) => {
                if (failInitUnsent && request.url.pathname === "/v2/post/publish/video/init/") {
                  failInitUnsent = false;
                  const unsent: NoAnswer = {
                    _tag: "NoAnswer",
                    sent: "unsent",
                    reason: "lookupFailed",
                  };
                  return Effect.fail(unsent);
                }
                return inner.send(request);
              },
            });
          }),
        ).pipe(Layer.provide(withInt64s(base.layer)));
        yield* Effect.gen(function* () {
          const adapter = yield* tiktokAdapter(settingsOf(`${store}/`));
          if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("TikTok redirect");
          const [reached] = yield* adapter.signIn.complete({
            code: "synthetic-code",
            redirectUri,
            kept: "",
            server: null,
          });
          if (reached === undefined) return yield* Effect.die("one creator reached");
          const sent = yield* callOf(reached.secret, "key-pull-unsent", {
            media: [{ assetId: video, altText: "" }],
            options: optionsOf(),
          });
          const unavailable = yield* adapter.publish(sent).pipe(Effect.flip);
          assert.strictEqual(unavailable._tag, "Unavailable");
          assert.lengthOf(fake.posts(), 0);
          const resumed = yield* adapter.resume(sent);
          assert.strictEqual(resumed._tag, "Live");
          assert.lengthOf(fake.posts(), 1);
        }).pipe(Effect.provide([wrappedHttp, Files, MemoryCallNotes]));
      }),
  );

  it.effect(
    "renews a BYO OAuth app token with its oauthAppId credentials and preserves oauthAppId",
    () =>
      Effect.gen(function* () {
        const seenTokens: Array<{
          readonly clientKey: string | null;
          readonly clientSecret: string | null;
        }> = [];
        const http = fakeHttp({
          [tiktokApi]: (request) => {
            if (request.path === "/v2/oauth/token/") {
              const form = new URLSearchParams(request.text);
              seenTokens.push({
                clientKey: form.get("client_key"),
                clientSecret: form.get("client_secret"),
              });
              if (
                form.get("client_key") !== "byo-tiktok-client-key" ||
                form.get("client_secret") !== "byo-tiktok-client-secret"
              ) {
                return { status: 401, body: { error: "invalid_client" } };
              }
              return {
                status: 200,
                body: {
                  access_token: "byo-tiktok-access-2",
                  refresh_token: "byo-tiktok-refresh-2",
                  expires_in: 86_400,
                  open_id: "synthetic-open-id",
                  scope: "user.info.basic,video.publish",
                },
              };
            }
            return { status: 404, body: {} };
          },
        });
        const keyring = `k1:${Buffer.alloc(32, 9).toString("base64")}`;
        const cipher = tokenCipherOf(keyring);
        const vaultLayer = TokenVaultLive.pipe(
          Layer.provide(Layer.mergeAll(MemoryTokenRows, cipher)),
        );
        const oauthAppsLayer = OAuthAppsStoreLive.pipe(
          Layer.provide(Layer.mergeAll(MemoryOAuthAppsRows, cipher)),
        );
        yield* Effect.gen(function* () {
          const adapter = yield* tiktokAdapter(settingsOf(null));
          const vault = yield* TokenVault;
          const oauthApps = yield* OAuthAppsStore;
          const app = yield* oauthApps.create({
            id: "oa_byo_tiktok_1",
            workspaceId,
            platform: "tiktok",
            name: "Customer TikTok App",
            clientId: "byo-tiktok-client-key",
            clientSecret: "byo-tiktok-client-secret",
            redirectUri: null,
            scopes: ["user.info.basic", "video.publish"],
          });
          yield* vault.save(
            socialAccountId,
            "tiktok",
            {
              accessToken: "byo-tiktok-access-1",
              refreshToken: "byo-tiktok-refresh-1",
              account: { id: "synthetic-open-id", server: null },
              oauthAppId: app.id,
            },
            "signIn",
          );
          const currentEntry = yield* vault.current(socialAccountId);
          const current = Option.getOrThrow(currentEntry);
          const saved = yield* renewAndSave(adapter, socialAccountId, current);
          assert.strictEqual(saved.generation, 2);
          assert.deepStrictEqual(seenTokens, [
            { clientKey: "byo-tiktok-client-key", clientSecret: "byo-tiktok-client-secret" },
          ]);
          const afterEntry = yield* vault.current(socialAccountId);
          const after = Option.getOrThrow(afterEntry);
          assert.strictEqual(after.secret.accessToken, "byo-tiktok-access-2");
          assert.strictEqual(after.secret.oauthAppId, app.id);

          // Deleting the BYO app fails with Unavailable(clientRefused) and never sends the token to Peal's default client.
          yield* oauthApps.remove(workspaceId, app.id);
          const missing = yield* renewAndSave(adapter, socialAccountId, after).pipe(Effect.flip);
          assert.strictEqual(missing._tag, "Unavailable");
          assert.strictEqual(seenTokens.length, 1);
        }).pipe(Effect.provide([http.layer, Files, MemoryCallNotes, vaultLayer, oauthAppsLayer]));
      }),
  );

  it.live(
    "PlatformCalls.through renewing after lookAt 401 resumes the noted publishId without a second init",
    () =>
      Effect.gen(function* () {
        const keyring = `k1:${Buffer.alloc(32, 11).toString("base64")}`;
        for (const mode of ["pull", "upload"] as const) {
          const fake = fakeTikTok();
          let initCalls = 0;
          let statusCalls = 0;
          const api = scripted((request) => {
            if (request.path === "/v2/post/publish/video/init/") initCalls += 1;
            if (request.path === "/v2/post/publish/status/fetch/") {
              statusCalls += 1;
              if (statusCalls === 1) {
                return {
                  status: 401,
                  body: {
                    error: {
                      code: "access_token_invalid",
                      message: "synthetic expired during status poll",
                      log_id: "synthetic-log",
                    },
                  },
                };
              }
            }
            return fake.servers[tiktokApi](request);
          });
          const http = fakeHttp({ ...fake.servers, [tiktokApi]: api.handler });
          const vaultLayer = TokenVaultLive.pipe(
            Layer.provide(Layer.mergeAll(MemoryTokenRows, tokenCipherOf(keyring))),
          );
          let renewalsRecorded = 0;
          const socialAccountsClient = mockSocialAccountsClient({
            Access: stubView(() =>
              Effect.succeed(
                connectedAccess({
                  workspaceId,
                  platform: "tiktok",
                  scopes: ["user.info.basic", "user.info.profile", "video.publish"],
                  generation: 1,
                }),
              ),
            ),
            RecordRenewal: () =>
              Effect.sync(() => {
                renewalsRecorded += 1;
                return stubReceipt(`Account:${socialAccountId}`, undefined, renewalsRecorded);
              }),
            RejectToken: () => Effect.succeed(stubReceipt(`Account:${socialAccountId}`, undefined)),
          });
          const base = Layer.mergeAll(
            withInt64s(http.layer),
            Files,
            MemoryCallNotes,
            vaultLayer,
            MemoryGate,
            socialAccountsClient,
          );
          yield* Effect.gen(function* () {
            const adapter = yield* tiktokAdapter(
              settingsOf(mode === "pull" ? `${store}/media/` : null),
            );
            if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("TikTok redirect");
            const [reached] = yield* adapter.signIn.complete({
              code: "synthetic-code",
              redirectUri,
              kept: "",
              server: null,
            });
            if (reached === undefined) return yield* Effect.die("one creator reached");
            const vault = yield* TokenVault;
            yield* vault.save(socialAccountId, "tiktok", reached.secret, "signIn");
            const template = yield* callOf(reached.secret, `key-renew-on-lookat-${mode}`, {
              media: [{ assetId: video, altText: "" }],
              options: optionsOf(),
            });
            const outcome = yield* Effect.gen(function* () {
              const calls = yield* PlatformCalls;
              return yield* calls.through(socialAccountId, (platformAdapter, grant) =>
                platformAdapter.publish({ ...template, grant }),
              );
            }).pipe(Effect.provide(PlatformCallsLive.pipe(Layer.provide(adaptersOf([adapter])))));
            assert.deepStrictEqual(outcome, {
              _tag: "Live",
              platformPostId: bigPostId,
              permalink: `https://www.tiktok.com/@synthetic.creator/video/${bigPostId}`,
            });
            // Must NOT send a second init or create a duplicate post on token renewal retry.
            assert.strictEqual(initCalls, 1);
            assert.lengthOf(fake.posts(), 1);
            assert.strictEqual(fake.posts()[0]?.publishId, "v_pub_synthetic~1");
            if (mode === "upload") {
              assert.lengthOf(fake.posts()[0]?.received ?? [], 1);
            }
            assert.strictEqual(renewalsRecorded, 1);
            const afterEntry = yield* vault.current(socialAccountId);
            const after = Option.getOrThrow(afterEntry);
            assert.strictEqual(after.generation, 2);
          }).pipe(Effect.provide(base));
        }
      }),
  );
});
