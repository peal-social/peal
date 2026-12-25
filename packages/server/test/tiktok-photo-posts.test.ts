import { describe, expect, it } from "@effect/vitest";
import type { TikTokOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { jsonReply, publishRecorded } from "./adapter-requests.ts";
import { withS3 } from "./media-harness.ts";

const photo = (name: string) => ({
  byteSize: 5,
  mimeType: "image/jpeg",
  url: `https://media.peal.example/${name}.jpg`,
});
const photos = [photo("one"), photo("two")];

const publish = (
  options: Omit<TikTokOptions, "platform">,
  {
    commentDisabled = false,
    media = photos,
    publicBaseUrl = "https://media.peal.example",
  }: {
    readonly commentDisabled?: boolean;
    readonly media?: ReadonlyArray<ReturnType<typeof photo>>;
    readonly publicBaseUrl?: string | null;
  } = {},
) =>
  publishRecorded(
    { media, targetOptions: { ...options, platform: "tiktok" } },
    ({ url }) =>
      jsonReply({
        data: url.pathname.includes("creator_info")
          ? { comment_disabled: commentDisabled, privacy_level_options: ["SELF_ONLY"] }
          : { publish_id: "pub_1" },
        error: { code: "ok", log_id: "log_1", message: "" },
      }),
    { s3PublicBaseUrl: Option.fromNullishOr(publicBaseUrl) },
  ).pipe(
    Effect.map(({ result, sent }) => ({
      result,
      sent,
      steps: sent.map(({ url }) => url.pathname.replace("/v2/post/publish/", "")),
    })),
  );

describe("TikTok photo posts", () => {
  it.effect("publishes photos with every photo option", () =>
    Effect.gen(function* () {
      const { result, sent, steps } = yield* publish({
        aiGenerated: true,
        autoAddMusic: true,
        brandOrganic: true,
        disableComment: false,
        photoCoverIndex: 1,
        photoTitle: " Winter menu ",
        privacyLevel: "SELF_ONLY",
      });

      expect(steps).toEqual(["creator_info/query/", "content/init/"]);
      expect(sent[1]?.fields).toEqual({
        is_aigc: true,
        media_type: "PHOTO",
        post_info: {
          auto_add_music: true,
          brand_content_toggle: false,
          brand_organic_toggle: true,
          description: "Synthetic post",
          disable_comment: false,
          privacy_level: "SELF_ONLY",
          title: "Winter menu",
        },
        post_mode: "DIRECT_POST",
        source_info: {
          photo_cover_index: 1,
          photo_images: photos.map(({ url }) => url),
          source: "PULL_FROM_URL",
        },
      });
      expect(result).toMatchObject({
        success: { externalPostId: "pub_1", liveVerified: false, mode: "direct" },
      });
    }),
  );

  it.effect("starts from the first photo, without comments or music, when nothing is set", () =>
    Effect.gen(function* () {
      const { sent } = yield* publish({ privacyLevel: "SELF_ONLY" });
      expect(sent[1]?.fields).toMatchObject({ source_info: { photo_cover_index: 0 } });
      expect(sent[1]?.fields["post_info"]).toEqual({
        brand_content_toggle: false,
        brand_organic_toggle: false,
        description: "Synthetic post",
        disable_comment: true,
        privacy_level: "SELF_ONLY",
      });
    }),
  );

  it.effect("keeps comments off for a creator who turned them off", () =>
    Effect.gen(function* () {
      const { sent } = yield* publish(
        { disableComment: false, privacyLevel: "SELF_ONLY" },
        { commentDisabled: true },
      );
      expect(sent[1]?.fields).toMatchObject({ post_info: { disable_comment: true } });
    }),
  );

  it.effect("sends photos to the creator's inbox with their words only", () =>
    Effect.gen(function* () {
      const { result, sent, steps } = yield* publish({
        deliveryMode: "draftInbox",
        photoTitle: "Winter menu",
      });
      expect(steps).toEqual(["content/init/"]);
      expect(sent[0]?.fields).toMatchObject({ post_mode: "MEDIA_UPLOAD" });
      expect(sent[0]?.fields["post_info"]).toEqual({
        description: "Synthetic post",
        title: "Winter menu",
      });
      expect(result).toMatchObject({ success: { mode: "draftInbox" } });
    }),
  );

  it.effect("doesn't ask TikTok to read photos from an address it can't trust", () =>
    Effect.gen(function* () {
      for (const publicBaseUrl of [null, "https://other.example"]) {
        const { result, steps } = yield* publish({ privacyLevel: "SELF_ONLY" }, { publicBaseUrl });
        expect(result).toMatchObject({ failure: { kind: "media_rejected" } });
        expect(steps).not.toContain("content/init/");
      }
    }),
  );

  it.effect("asks TikTok to read the photos of a private bucket from Peal's own domain", () =>
    Effect.gen(function* () {
      const signedPhoto = {
        ...photo("one"),
        url: "https://api.peal.example/api/media/signed/ws_1/med_1/1798200000/ab12",
      };
      const { result, sent } = yield* publishRecorded(
        {
          media: [signedPhoto],
          targetOptions: { deliveryMode: "draftInbox", platform: "tiktok" },
        },
        () =>
          jsonReply({
            data: { publish_id: "pub_1" },
            error: { code: "ok", log_id: "log_1", message: "" },
          }),
        { ...withS3, apiUrl: "https://api.peal.example", s3PublicBaseUrl: Option.none() },
      );
      expect(sent[0]?.fields).toMatchObject({ source_info: { photo_images: [signedPhoto.url] } });
      expect(result).toMatchObject({ success: { externalPostId: "pub_1" } });
    }),
  );

  it.effect("refuses an audience the creator doesn't have, and a post without files", () =>
    Effect.gen(function* () {
      const audience = yield* publish({ privacyLevel: "PUBLIC_TO_EVERYONE" });
      expect(audience.result).toMatchObject({ failure: { kind: "content_rejected" } });
      expect(audience.steps).toEqual(["creator_info/query/"]);

      const empty = yield* publish({ privacyLevel: "SELF_ONLY" }, { media: [] });
      expect(empty.result).toMatchObject({ failure: { kind: "media_rejected" } });
      expect(empty.steps).toEqual([]);
    }),
  );
});
