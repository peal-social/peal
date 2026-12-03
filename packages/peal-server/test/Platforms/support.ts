import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Key } from "peal-domain-media/Asset/Key";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { PublishCall } from "../../src/Platforms/Adapter.ts";
import { MediaFiles } from "../../src/Platforms/MediaFiles.ts";
import { MediaRefused } from "../../src/Platforms/Refusal/MediaRefused.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";

/** A 1×1 PNG. */
export const png = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

export const workspaceId = WorkspaceId.make("ws-platforms");
export const socialAccountId = SocialAccountId.make("acc_platforms_test");
export const image = MediaAssetId.make("asset-platforms-image");

/** The media model's files as an adapter reads them: one ready PNG. */
export const OnePng = Layer.succeed(MediaFiles, {
  hold: () => Effect.void,
  deliver: ({ assetId }) =>
    assetId === image
      ? Effect.succeed({
          assetId,
          contentType: "image/png" as const,
          kind: "image" as const,
          byteSize: png.byteLength,
          metadata: { width: 1, height: 1, durationMs: null, codec: null, pages: null },
          altText: null,
          fileName: `${assetId}.png`,
          key: Key.make(`media/${workspaceId}/${assetId}.png`),
          download: {
            method: "GET" as const,
            url: "https://bucket.invalid/synthetic",
            headers: {},
            expiresAt: DateTime.makeUnsafe(0),
          },
        })
      : Effect.fail(MediaRefused.make({ code: "mediaUnavailable" })),
  bytes: () => Effect.succeed(png),
  slice: (_, { start, end }) => Effect.succeed(png.subarray(start, end)),
});

/** One part's call, sent now under `key`. */
export const callOf = (secret: Secret, key: string, overrides: Partial<PublishCall> = {}) =>
  Effect.map(DateTime.now, (startedAt): PublishCall => ({
    grant: { socialAccountId, secret },
    workspaceId,
    text: "Hello from a synthetic test #peal https://peal.example",
    media: [{ assetId: image, altText: "A synthetic pixel" }],
    replyTo: null,
    poll: null,
    options: null,
    idempotencyKey: key,
    startedAt,
    ...overrides,
  }));

/**
 * A fake server whose next requests that `match` accepts get the replies
 * given (a refusal the fake never makes on its own), in order; every other
 * request reaches the fake.
 */
export const scripted = (handler: Handler) => {
  const waiting: Array<{ readonly match: (request: Incoming) => boolean; readonly reply: Reply }> =
    [];
  return {
    handler: (request: Incoming): Reply => {
      const index = waiting.findIndex((each) => each.match(request));
      const found = waiting[index];
      if (found === undefined) return handler(request);
      waiting.splice(index, 1);
      return found.reply;
    },
    answerNext: (match: (request: Incoming) => boolean, ...replies: ReadonlyArray<Reply>) => {
      for (const reply of replies) waiting.push({ match, reply });
    },
  };
};
