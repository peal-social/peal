import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Key } from "peal-domain-media/Asset/Key";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { MediaFiles } from "../../src/Platforms/MediaFiles.ts";
import { MediaRefused } from "../../src/Platforms/Refusal/MediaRefused.ts";
import { telegramAdapter } from "../../src/Platforms/Telegram/TelegramAdapter.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { botToken, fakeTelegram } from "./chatFakes.ts";
import { fakeHttp } from "./fakeServers.ts";
import { callOf, image, png, socialAccountId, workspaceId } from "./support.ts";

// The Telegram adapter against a fake Bot API: the bot and the chat checked
// before anything is kept, a text, a photo, an album (hand-written: the SDK
// cannot attach an album's files), a thread's next part, a lost answer
// never sent again, edits and deletion, and the refusals by Telegram's
// own codes. The bot's token is never in a refusal.

const origin = "https://telegram.test";
const video = MediaAssetId.make("asset-platforms-video");
const second = MediaAssetId.make("asset-platforms-second");

/** A PNG, a second PNG and an MP4, as the media model delivers them. */
const Files = Layer.succeed(MediaFiles, {
  hold: () => Effect.void,
  deliver: ({ assetId }) => {
    const kind = assetId === video ? ("video" as const) : ("image" as const);
    const contentType = assetId === video ? ("video/mp4" as const) : ("image/png" as const);
    return assetId === image || assetId === video || assetId === second
      ? Effect.succeed({
          assetId,
          contentType,
          kind,
          byteSize: png.byteLength,
          metadata: {
            width: 1,
            height: 1,
            durationMs: assetId === video ? 2500 : null,
            codec: null,
            pages: null,
          },
          altText: null,
          fileName: `${assetId}.${assetId === video ? "mp4" : "png"}`,
          key: Key.make(`media/${workspaceId}/${assetId}`),
          download: {
            method: "GET" as const,
            url: "https://bucket.invalid/synthetic",
            headers: {},
            expiresAt: DateTime.makeUnsafe(0),
          },
        })
      : Effect.fail(MediaRefused.make({ code: "mediaUnavailable" }));
  },
  // A video is never read whole: it is streamed into its request.
  bytes: (file) => (file.kind === "video" ? Effect.die("a video read whole") : Effect.succeed(png)),
  slice: (_, { start, end }) => Effect.succeed(png.subarray(start, end)),
});

const setUp = Effect.gen(function* () {
  const telegram = fakeTelegram();
  const http = fakeHttp({ [origin]: telegram.handler });
  const adapter = yield* telegramAdapter({ api: origin }).pipe(
    Effect.provide([http.layer, Files, MemoryCallNotes]),
  );
  const signIn = adapter.signIn;
  if (signIn._tag !== "Secret") return yield* Effect.die("Telegram connects with a bot's token");

  return { telegram, http, adapter, signIn };
});

const connected = Effect.gen(function* () {
  const set = yield* setUp;
  const reached = yield* set.signIn.connect({ identifier: "@peal_synthetic", secret: botToken });

  return { ...set, secret: reached.secret as Secret, reached };
});

const reasonOf = (failure: { readonly _tag: string }) =>
  "reason" in failure ? failure.reason : failure._tag;

describe("Telegram", () => {
  it.effect(
    "connects a channel the bot may post in, by its public name, and keeps the chat's id",
    () =>
      Effect.gen(function* () {
        const { reached, telegram } = yield* connected;
        assert.strictEqual(reached.platformAccountId, "-1001234");
        assert.strictEqual(reached.handle, "@peal_synthetic");
        assert.strictEqual(reached.displayName, "Peal synthetic");
        assert.deepStrictEqual(reached.secret.account, { id: "-1001234", server: null });
        assert.deepStrictEqual(
          telegram.requests().map((request) => request.method),
          ["getMe", "getChat", "getChatMember"],
        );
      }),
  );

  it.effect(
    "refuses before any call a token or a chat of the wrong shape; then a refused token, a private chat, a bot that may not post",
    () =>
      Effect.gen(function* () {
        const { signIn, telegram } = yield* setUp;
        const refused = (identifier: string, secret: string) =>
          signIn.connect({ identifier, secret }).pipe(Effect.flip, Effect.map(reasonOf));
        const badToken = yield* refused("@peal_synthetic", "not a token");
        assert.strictEqual(badToken, "credentialsRefused");
        const badChat = yield* refused("not a chat!", botToken);
        assert.strictEqual(badChat, "chatNotFound");
        assert.strictEqual(telegram.requests().length, 0);
        const wrongToken = yield* refused("@peal_synthetic", "123456:synthetic-other-token");
        assert.strictEqual(wrongToken, "credentialsRefused");
        const unknownChat = yield* refused("@unknown_chat", botToken);
        assert.strictEqual(unknownChat, "chatNotFound");
        const privateChat = yield* refused("@someone", botToken);
        assert.strictEqual(privateChat, "chatKindNotSupported");
        const mutedChat = yield* refused("@peal_muted", botToken);
        assert.strictEqual(mutedChat, "cannotPost");
        // A group where the bot is a member connects.
        const group = yield* signIn.connect({ identifier: "@peal_readers", secret: botToken });
        assert.strictEqual(group.handle, "Peal readers");
      }),
  );

  it.effect("the token never appears in a refusal", () =>
    Effect.gen(function* () {
      const { signIn, http } = yield* setUp;
      yield* http.next(origin, () => true, "unreachable");
      const failure = yield* signIn
        .connect({ identifier: "@peal_synthetic", secret: botToken })
        .pipe(Effect.flip);
      assert.strictEqual(failure._tag, "Unavailable");
      assert.notInclude(JSON.stringify(failure), "synthetic-bot-token");
    }),
  );

  it.effect(
    "a text goes out with sendMessage, silent and without its preview as the options say, linked by the chat's name",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, telegram } = yield* connected;
        const textCall = yield* callOf(secret, "key-text", {
          media: [],
          options: { platform: "telegram", silent: true, linkPreview: false },
        });
        const outcome = yield* adapter.publish(textCall);
        assert.strictEqual(outcome._tag, "Live");
        if (outcome._tag !== "Live") return;
        const [message] = telegram.messages();
        assert.strictEqual(outcome.platformPostId, `t:${message?.id}`);
        assert.strictEqual(outcome.permalink, `https://t.me/peal_synthetic/${message?.id}`);
        assert.strictEqual(message?.method, "sendMessage");
        assert.strictEqual(message?.params.fields["chat_id"], "-1001234");
        assert.strictEqual(message?.params.fields["disable_notification"], "true");
        assert.include(message?.params.fields["link_preview_options"] ?? "", "is_disabled");
      }),
  );

  it.effect("a photo goes out with sendPhoto and its caption; a video with its facts", () =>
    Effect.gen(function* () {
      const { adapter, secret, telegram } = yield* connected;
      const photoCall = yield* callOf(secret, "key-photo");
      const photo = yield* adapter.publish(photoCall);
      assert.strictEqual(
        photo._tag === "Live" ? photo.platformPostId.startsWith("m:") : false,
        true,
      );
      const videoCall = yield* callOf(secret, "key-video", {
        media: [{ assetId: video, altText: "" }],
      });
      const clip = yield* adapter.publish(videoCall);
      assert.strictEqual(clip._tag, "Live");
      const [first, then] = telegram.messages();
      assert.strictEqual(first?.method, "sendPhoto");
      assert.strictEqual(first?.params.files[0]?.name, "photo");
      assert.include(first?.text ?? "", "Hello from a synthetic test");
      assert.strictEqual(then?.method, "sendVideo");
      assert.strictEqual(then?.params.fields["duration"], "3");
      assert.strictEqual(then?.params.fields["supports_streaming"], "true");
    }),
  );

  it.effect(
    "two files go out as one album, the text the first one's caption, every message kept in the post's id",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, telegram } = yield* connected;
        const albumCall = yield* callOf(secret, "key-album", {
          media: [
            { assetId: image, altText: "" },
            { assetId: video, altText: "" },
          ],
        });
        const outcome = yield* adapter.publish(albumCall);
        const albums = telegram.requests().filter((request) => request.method === "sendMediaGroup");
        assert.strictEqual(albums.length, 1);
        assert.strictEqual(albums[0]?.params.files.length, 2);
        const ids = telegram.messages().map((message) => message.id);
        assert.strictEqual(
          outcome._tag === "Live" ? outcome.platformPostId : null,
          `m:${ids.join(",")}`,
        );
        const items = JSON.parse(albums[0]?.params.fields["media"] ?? "[]") as ReadonlyArray<{
          readonly media?: string;
          readonly caption?: string;
          readonly type?: string;
        }>;
        assert.strictEqual(items[0]?.media, "attach://file0");
        assert.include(items[0]?.caption ?? "", "Hello from a synthetic test");
        assert.strictEqual(items[1]?.type, "video");
      }),
  );

  it.effect("a thread's next part replies to the first message of the part before", () =>
    Effect.gen(function* () {
      const { adapter, secret, telegram } = yield* connected;
      const firstCall = yield* callOf(secret, "key-first", { media: [] });
      const first = yield* adapter.publish(firstCall);
      const parent = first._tag === "Live" ? first.platformPostId : "";
      const nextCall = yield* callOf(secret, "key-next", {
        media: [],
        replyTo: { parent, root: parent },
      });
      yield* adapter.publish(nextCall);
      const reply = telegram.messages()[1];
      assert.strictEqual(
        JSON.parse(reply?.params.fields["reply_parameters"] ?? "{}").message_id,
        telegram.messages()[0]?.id,
      );
    }),
  );

  it.effect("a send whose answer was lost is unknown, sent once; resume never sends again", () =>
    Effect.gen(function* () {
      const { adapter, secret, telegram, http } = yield* connected;
      const call = yield* callOf(secret, "key-lost", { media: [] });
      yield* http.next(origin, (request) => request.path.endsWith("/sendMessage"), "loseAnswer");
      const lostPublish = yield* adapter.publish(call);
      assert.deepStrictEqual(lostPublish, {
        _tag: "Unknown",
        reason: "noResponse",
      });
      const lostResume = yield* adapter.resume(call);
      assert.deepStrictEqual(lostResume, {
        _tag: "Unknown",
        reason: "noResponse",
      });
      assert.strictEqual(telegram.messages().length, 1);
      // An album's lost answer is unknown too.
      yield* http.next(origin, (request) => request.path.endsWith("/sendMediaGroup"), "loseAnswer");
      const albumCall = yield* callOf(secret, "key-lost-album", {
        media: [
          { assetId: image, altText: "" },
          { assetId: second, altText: "" },
        ],
      });
      const album = yield* adapter.publish(albumCall);
      assert.deepStrictEqual(album, { _tag: "Unknown", reason: "noResponse" });
    }),
  );

  it.effect("a call never begun is made by resume, once: no note says the send went", () =>
    Effect.gen(function* () {
      const { adapter, secret, telegram } = yield* connected;
      const call = yield* callOf(secret, "key-never-begun", { media: [] });
      const resumed = yield* adapter.resume(call);
      assert.strictEqual(resumed._tag, "Live");
      const repeatResume = yield* adapter.resume(call);
      assert.deepStrictEqual(repeatResume, {
        _tag: "Unknown",
        reason: "noResponse",
      });
      assert.strictEqual(telegram.messages().length, 1);
    }),
  );

  it.effect("a request that never left is unavailable", () =>
    Effect.gen(function* () {
      const set = yield* connected;
      const adapter = yield* telegramAdapter({ api: "https://nowhere.test" }).pipe(
        Effect.provide([set.http.layer, Files, MemoryCallNotes]),
      );
      const unsentCall = yield* callOf(set.secret, "key-unsent", { media: [] });
      const failure = yield* adapter.publish(unsentCall).pipe(Effect.flip);
      assert.strictEqual(failure._tag, "Unavailable");
    }),
  );

  it.effect("a revoked token is the token's refusal; a migrated group is refused as sent", () =>
    Effect.gen(function* () {
      const { adapter, secret, telegram } = yield* connected;
      const movedCall = yield* callOf(
        { ...secret, account: { id: "-1000000", server: null } },
        "key-moved",
        {
          media: [],
        },
      );
      const moved = yield* adapter.publish(movedCall).pipe(Effect.flip);
      assert.strictEqual(moved._tag === "ContentRefused" ? moved.code : moved._tag, "chatMigrated");
      telegram.revoke();
      const revokedCall = yield* callOf(secret, "key-revoked", { media: [] });
      const refused = yield* adapter.publish(revokedCall).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.effect(
    "a bot removed from its chat is refused as the post's, never as its token's: renewing mends nothing",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, telegram } = yield* connected;
        telegram.kick();
        const kickedCall = yield* callOf(secret, "key-kicked", { media: [] });
        const refused = yield* adapter.publish(kickedCall).pipe(Effect.flip);
        assert.strictEqual(
          refused._tag === "ContentRefused" ? refused.code : refused._tag,
          "cannotPost",
        );
      }),
  );

  it.effect(
    "a text and a caption are edited; the same text again on a call made again is done; an album is deleted whole",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, telegram } = yield* connected;
        const grant = { socialAccountId, secret };
        const textCall = yield* callOf(secret, "key-edit-text", { media: [] });
        const text = yield* adapter.publish(textCall);
        const textId = text._tag === "Live" ? text.platformPostId : "";
        yield* (
          adapter.edit?.({
            grant,
            platformPostId: textId,
            resumed: false,
            text: "Edited, synthetic",
          }) ?? Effect.void
        );
        assert.strictEqual(telegram.messages()[0]?.text, "Edited, synthetic");
        const same = yield* (
          adapter.edit?.({
            grant,
            platformPostId: textId,
            resumed: false,
            text: "Edited, synthetic",
          }) ?? Effect.void
        ).pipe(Effect.flip);
        assert.strictEqual(
          same._tag === "ContentRefused" ? same.code : same._tag,
          "editRefusedOrSame",
        );
        yield* (
          adapter.edit?.({
            grant,
            platformPostId: textId,
            resumed: true,
            text: "Edited, synthetic",
          }) ?? Effect.void
        );
        const albumCall = yield* callOf(secret, "key-edit-album", {
          media: [
            { assetId: image, altText: "" },
            { assetId: second, altText: "" },
          ],
        });
        const album = yield* adapter.publish(albumCall);
        const albumId = album._tag === "Live" ? album.platformPostId : "";
        yield* (
          adapter.edit?.({
            grant,
            platformPostId: albumId,
            resumed: false,
            text: "A new caption",
          }) ?? Effect.void
        );
        assert.strictEqual(telegram.messages()[1]?.text, "A new caption");
        yield* adapter.remove?.({ grant, platformPostId: albumId, resumed: false }) ?? Effect.void;
        assert.deepStrictEqual(
          telegram
            .messages()
            .slice(1)
            .map((message) => message.deleted),
          [true, true],
        );
        const invalid = yield* (
          adapter.remove?.({ grant, platformPostId: "not-ours", resumed: false }) ?? Effect.void
        ).pipe(Effect.flip);
        assert.strictEqual(
          invalid._tag === "ContentRefused" ? invalid.code : invalid._tag,
          "invalidPlatformId",
        );
      }),
  );
});
