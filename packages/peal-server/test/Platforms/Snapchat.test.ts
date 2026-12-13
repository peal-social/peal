import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { Key } from "peal-domain-media/Asset/Key";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { File, PublishCall } from "../../src/Platforms/Adapter.ts";
import { CallNotes, MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { MediaFiles } from "../../src/Platforms/MediaFiles.ts";
import { MediaRefused } from "../../src/Platforms/Refusal/MediaRefused.ts";
import {
  encryptedSizeOf,
  partCountOf,
  snapchatAdapter,
} from "../../src/Platforms/Snapchat/SnapchatAdapter.ts";
import type { SnapchatSettings } from "../../src/Platforms/Snapchat/SnapchatApi.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";
import {
  fakeSnapchat,
  profileId,
  type SnapchatFakeOptions,
  snapAccounts,
  snapApi,
} from "./snapchatFake.ts";
import { callOf, socialAccountId, workspaceId } from "./support.ts";

// The Snapchat adapter against a fake of Snap's accounts host and Public
// Profile API: the sign-in to the account's own profile, a video encrypted
// and sent in parts (the fake decrypts them back to the file), the
// Spotlight posted once, a lost answer left unknown, and the refusals.

const redirectUri = "https://app.peal.test/connect/snapchat/callback";
// Four blocks a part in tests, Snap's 32 MiB in production.
const partSize = 64;

const clip = MediaAssetId.make("asset-snap-clip");
const evenClip = MediaAssetId.make("asset-snap-even-clip");
const still = MediaAssetId.make("asset-snap-still");

const held: Record<string, { readonly file: File; readonly bytes: Uint8Array }> = {};
const hold = (assetId: MediaAssetId, contentType: "video/mp4" | "image/jpeg", size: number) => {
  const bytes = new Uint8Array(size).map((_, index) => (index * 7) % 256);
  held[assetId] = {
    bytes,
    file: {
      assetId,
      contentType,
      kind: contentType === "video/mp4" ? "video" : "image",
      byteSize: size,
      metadata: {
        width: 1080,
        height: 1920,
        durationMs: contentType === "video/mp4" ? 10_000 : null,
        codec: null,
        pages: null,
      },
      altText: null,
      fileName: `${assetId}.bin`,
      key: Key.make(`media/${workspaceId}/${assetId}`),
      download: {
        method: "GET",
        url: `https://media.peal.test/${assetId}`,
        headers: {},
        expiresAt: DateTime.makeUnsafe(0),
      },
    },
  };
};
hold(clip, "video/mp4", 200);
// A whole number of parts: the last part is the padding block alone.
hold(evenClip, "video/mp4", 192);
hold(still, "image/jpeg", 50);

const Files = Layer.succeed(MediaFiles, {
  hold: () => Effect.void,
  deliver: ({ assetId }) => {
    const found = held[assetId];
    return found === undefined
      ? Effect.fail(MediaRefused.make({ code: "mediaUnavailable" }))
      : Effect.succeed(found.file);
  },
  bytes: (file) => Effect.succeed(held[file.assetId]?.bytes ?? new Uint8Array()),
  slice: (file, { start, end }) =>
    Effect.succeed((held[file.assetId]?.bytes ?? new Uint8Array()).subarray(start, end)),
});

const settings: SnapchatSettings = {
  clientId: "synthetic-snap-client",
  clientSecret: Redacted.make("synthetic-snap-secret"),
  accounts: new URL(snapAccounts),
  api: new URL(snapApi),
  partSize,
};

const withSnapchat = <A, E>(
  options: SnapchatFakeOptions,
  body: (context: {
    readonly fake: ReturnType<typeof fakeSnapchat>;
    readonly http: ReturnType<typeof fakeHttp>;
    readonly adapter: Effect.Success<ReturnType<typeof snapchatAdapter>>;
    readonly secret: Secret;
    readonly call: (key: string, overrides?: Partial<PublishCall>) => Effect.Effect<PublishCall>;
  }) => Effect.Effect<A, E, CallNotes | MediaFiles>,
) => {
  const fake = fakeSnapchat(options);
  const http = fakeHttp(fake.servers);
  return Effect.gen(function* () {
    const adapter = yield* snapchatAdapter(settings);
    if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("Snapchat signs in on a page");
    // A fake that refuses the sign-in leaves the case its own steps.
    const [reached] = yield* adapter.signIn
      .complete({ code: "synthetic-code", redirectUri, kept: "", server: null })
      .pipe(Effect.orElseSucceed(() => []));
    const secret: Secret = reached?.secret ?? { accessToken: "none", refreshToken: null };
    const call = (key: string, overrides: Partial<PublishCall> = {}) =>
      callOf(secret, key, { media: [{ assetId: clip, altText: "" }], ...overrides });
    return yield* body({ fake, http, adapter, secret, call });
  }).pipe(Effect.provide([http.layer, Files, MemoryCallNotes]));
};

describe("Snapchat", () => {
  it("cuts the encryption every part, the padding always there", () => {
    assert.strictEqual(encryptedSizeOf(200), 208);
    assert.strictEqual(encryptedSizeOf(192), 208);
    assert.strictEqual(partCountOf(200, partSize), 4);
    assert.strictEqual(partCountOf(31 * 1024 * 1024, 32 * 1024 * 1024), 1);
  });

  it.effect(
    "signs in to Snap's page with the one scope and connects the account's own profile",
    () =>
      withSnapchat({}, ({ adapter, secret }) =>
        Effect.gen(function* () {
          if (adapter.signIn._tag !== "Redirect") return assert.fail("a page");
          const started = yield* adapter.signIn.start({
            state: "synthetic-state",
            redirectUri,
            server: null,
          });
          const url = new URL(started.url);
          assert.strictEqual(url.origin + url.pathname, `${snapAccounts}/login/oauth2/authorize`);
          assert.strictEqual(url.searchParams.get("scope"), "snapchat-profile-api");
          assert.strictEqual(url.searchParams.get("client_id"), "synthetic-snap-client");
          const [reached] = yield* adapter.signIn.complete({
            code: "synthetic-code",
            redirectUri,
            kept: "",
            server: null,
          });
          assert.strictEqual(reached?.platformAccountId, profileId);
          assert.strictEqual(reached?.handle, "@synthetic.snap");
          assert.strictEqual(reached?.avatarUrl, "https://logo.snapchat.test/synthetic.png");
          assert.strictEqual(secret.account?.id, profileId);
          assert.strictEqual(reached?.lifetime._tag, "Renewable");
        }),
      ),
  );

  it.effect(
    "connects nothing for an account without a Public Profile, and fails while Snap has not allowlisted the app",
    () =>
      Effect.gen(function* () {
        yield* withSnapchat({ profile: "none" }, ({ adapter }) =>
          Effect.gen(function* () {
            if (adapter.signIn._tag !== "Redirect") return assert.fail("a page");
            const reached = yield* adapter.signIn.complete({
              code: "synthetic-code",
              redirectUri,
              kept: "",
              server: null,
            });
            assert.deepStrictEqual(reached, []);
          }),
        );
        yield* withSnapchat({ profile: "forbidden" }, ({ adapter }) =>
          Effect.gen(function* () {
            if (adapter.signIn._tag !== "Redirect") return assert.fail("a page");
            const refused = yield* adapter.signIn
              .complete({ code: "synthetic-code", redirectUri, kept: "", server: null })
              .pipe(Effect.flip);
            assert.strictEqual(
              refused._tag === "SignInRefused" ? refused.reason : refused._tag,
              "failed",
            );
            const denied = yield* adapter.signIn
              .complete({ code: "another-code", redirectUri, kept: "", server: null })
              .pipe(Effect.flip);
            assert.strictEqual(
              denied._tag === "SignInRefused" ? denied.reason : denied._tag,
              "denied",
            );
          }),
        );
      }),
  );

  it.effect(
    "posts a Spotlight: the video encrypted in parts that join and decrypt to the file, the text its description",
    () =>
      withSnapchat({}, ({ fake, adapter, call }) =>
        Effect.gen(function* () {
          const spotlightCall = yield* call("key-spotlight");
          const outcome = yield* adapter.publish(spotlightCall);
          assert.deepStrictEqual(outcome, {
            _tag: "Live",
            platformPostId: "synthetic-spotlight-1",
            permalink: null,
          });
          const [object] = fake.media();
          if (object === undefined) return assert.fail("one media object");
          assert.deepStrictEqual(
            object.parts.map((part) => [part.number, part.bytes.byteLength]),
            [
              [1, 64],
              [2, 64],
              [3, 64],
              [4, 16],
            ],
          );
          assert.deepStrictEqual(new Uint8Array(fake.decrypted(object)), held[clip]?.bytes);
          assert.isTrue(object.finalized);
          assert.deepStrictEqual(fake.spotlights(), [
            {
              media_id: object.mediaId,
              locale: "en_US",
              description: "Hello from a synthetic test #peal https://peal.example",
            },
          ]);
        }),
      ),
  );

  it.effect(
    "sends a file of a whole number of parts with its padding as a last part of its own, and the locale chosen",
    () =>
      withSnapchat({}, ({ fake, adapter, call }) =>
        Effect.gen(function* () {
          const evenCall = yield* call("key-even", {
            media: [{ assetId: evenClip, altText: "" }],
            options: { platform: "snapchat", locale: "fr_FR" },
          });
          yield* adapter.publish(evenCall);
          const [object] = fake.media();
          if (object === undefined) return assert.fail("one media object");
          assert.deepStrictEqual(
            object.parts.map((part) => part.bytes.byteLength),
            [64, 64, 64, 16],
          );
          assert.deepStrictEqual(new Uint8Array(fake.decrypted(object)), held[evenClip]?.bytes);
          assert.strictEqual(fake.spotlights()[0]?.["locale"], "fr_FR");
        }),
      ),
  );

  it.effect("refuses, unsent, what a Spotlight cannot show: no file, a photo, two files", () =>
    withSnapchat({}, ({ fake, adapter, call }) =>
      Effect.gen(function* () {
        for (const media of [
          [],
          [{ assetId: still, altText: "" }],
          [
            { assetId: clip, altText: "" },
            { assetId: clip, altText: "" },
          ],
        ]) {
          const refusedCall = yield* call("key-refused", { media });
          const refused = yield* adapter.publish(refusedCall).pipe(Effect.flip);
          assert.strictEqual(refused._tag, "MediaRefused");
        }
        assert.lengthOf(fake.media(), 0);
      }),
    ),
  );

  it.effect(
    "a Spotlight whose answer was lost is unknown, and resuming it never posts it again",
    () =>
      withSnapchat({}, ({ fake, http, adapter, call }) =>
        Effect.gen(function* () {
          const sent = yield* call("key-lost");
          yield* http.next(
            snapApi,
            (request) => request.path.endsWith("/spotlights"),
            "loseAnswer",
          );
          const lostPublish = yield* adapter.publish(sent);
          assert.deepStrictEqual(lostPublish, {
            _tag: "Unknown",
            reason: "noResponse",
          });
          const lostResume = yield* adapter.resume(sent);
          assert.deepStrictEqual(lostResume, {
            _tag: "Unknown",
            reason: "noResponse",
          });
          assert.lengthOf(fake.spotlights(), 1);
        }),
      ),
  );

  it.effect(
    "resumes a call stopped before its Spotlight by publishing it, with a new media object",
    () =>
      withSnapchat({}, ({ fake, http, adapter, call }) =>
        Effect.gen(function* () {
          const sent = yield* call("key-stopped");
          // The upload's finish never answered: nothing was posted, nothing noted.
          yield* http.next(snapApi, (request) => request.text.includes("FINALIZE"), "unreachable");
          const failed = yield* adapter.publish(sent).pipe(Effect.flip);
          assert.strictEqual(failed._tag, "Unavailable");
          assert.strictEqual((yield* adapter.resume(sent))._tag, "Live");
          assert.lengthOf(fake.media(), 2);
          assert.lengthOf(fake.spotlights(), 1);
        }),
      ),
  );

  it.effect(
    "takes a bare 401 as the token's, and never sends the token to an address Snap's answer names elsewhere",
    () =>
      Effect.gen(function* () {
        yield* withSnapchat({}, ({ fake, adapter, call }) =>
          Effect.gen(function* () {
            fake.revoke();
            const revokedCall = yield* call("key-revoked");
            const refused = yield* adapter.publish(revokedCall).pipe(Effect.flip);
            assert.strictEqual(refused._tag, "TokenRefused");
          }),
        );
        yield* withSnapchat({ foreignPath: true }, ({ fake, adapter, call }) =>
          Effect.gen(function* () {
            const foreignCall = yield* call("key-foreign");
            const refused = yield* adapter.publish(foreignCall).pipe(Effect.flip);
            assert.strictEqual(
              refused._tag === "Unavailable" ? refused.code : null,
              "unexpectedPath",
            );
            assert.lengthOf(fake.media()[0]?.parts ?? [], 0);
          }),
        );
      }),
  );

  it.effect(
    "renews, keeping the refresh token when Snap answers none, and a refused refresh is the token's",
    () =>
      withSnapchat({ refreshWithoutToken: true }, ({ adapter, secret }) =>
        Effect.gen(function* () {
          const renewed = yield* adapter.renew!({ socialAccountId, secret });
          assert.strictEqual(renewed.secret.refreshToken, secret.refreshToken);
          assert.strictEqual(renewed.secret.account?.id, profileId);
          const refused = yield* adapter.renew!({
            socialAccountId,
            secret: { ...secret, refreshToken: "synthetic-spent" },
          }).pipe(Effect.flip);
          assert.strictEqual(refused._tag, "TokenRefused");
        }),
      ),
  );
});
