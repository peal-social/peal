import { describe, expect, it } from "@effect/vitest";
import type { YouTubeOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import { jsonReply, publishRecorded } from "./adapter-requests.ts";

const cover = { byteSize: 5, mimeType: "image/png", url: "https://cdn.peal.example/cover.png" };

const upload = (
  options: Omit<YouTubeOptions, "platform">,
  {
    coverMedia,
    thumbnailStatus = 200,
  }: {
    readonly coverMedia?: typeof cover;
    readonly thumbnailStatus?: number;
  } = {},
) =>
  publishRecorded(
    {
      ...(coverMedia !== undefined ? { coverMedia } : {}),
      media: [{ byteSize: 9, mimeType: "video/mp4", url: "https://cdn.peal.example/video.mp4" }],
      targetOptions: { ...options, platform: "youtube", title: "Synthetic video" },
    },
    ({ url }) => {
      if (url.hostname === "cdn.peal.example") {
        return { body: url.pathname === "/cover.png" ? "cover" : "the-video", status: 200 };
      }

      if (url.pathname.includes("/thumbnails/")) {
        return jsonReply(
          thumbnailStatus === 200 ? {} : { error: { message: "No" } },
          thumbnailStatus,
        );
      }
      // A video upload is resumable: the first answer says where the file goes.
      if (url.searchParams.get("uploadType") === "resumable") {
        const location = "https://youtube.googleapis.com/session/video";

        return { body: "", headers: { location }, status: 200 };
      }

      return jsonReply({ id: "yt_1" });
    },
  ).pipe(
    Effect.map(({ result, sent }) => ({
      insert: sent.find(({ url }) => url.pathname.includes("/videos")),
      result,
      sent,
      thumbnail: sent.find(({ url }) => url.pathname.includes("/thumbnails/")),
    })),
  );

describe("YouTube video options", () => {
  it.effect("sends every option in the part of the video it belongs to", () =>
    Effect.gen(function* () {
      const { insert } = yield* upload({
        categoryId: "22",
        containsSyntheticMedia: true,
        defaultLanguage: "en",
        embeddable: false,
        license: "creativeCommon",
        notifySubscribers: false,
        publicStatsViewable: false,
        recordingDate: "2026-12-01",
      });

      expect(insert?.fields).toEqual({
        recordingDetails: { recordingDate: "2026-12-01T00:00:00.000Z" },
        snippet: {
          categoryId: "22",
          defaultLanguage: "en",
          description: "Synthetic post",
          title: "Synthetic video",
        },
        status: {
          containsSyntheticMedia: true,
          embeddable: false,
          license: "creativeCommon",
          privacyStatus: "public",
          publicStatsViewable: false,
          selfDeclaredMadeForKids: false,
        },
      });
      expect(insert?.url.searchParams.get("notifySubscribers")).toBe("false");
      expect(insert?.url.searchParams.getAll("part").join(",")).toBe(
        "snippet,status,recordingDetails",
      );
    }),
  );

  it.effect("leaves YouTube's own defaults alone when nothing is set", () =>
    Effect.gen(function* () {
      const { insert, thumbnail } = yield* upload({});

      expect(insert?.fields).toEqual({
        snippet: { description: "Synthetic post", title: "Synthetic video" },
        status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
      });
      expect(insert?.url.searchParams.has("notifySubscribers")).toBe(false);
      expect(thumbnail).toBeUndefined();
    }),
  );

  it.effect("sets the thumbnail once the video is uploaded", () =>
    Effect.gen(function* () {
      const { result, sent, thumbnail } = yield* upload({}, { coverMedia: cover });

      expect(thumbnail?.url.searchParams.get("videoId")).toBe("yt_1");
      expect(thumbnail?.text).toBe("cover");
      expect(sent.at(-1)).toBe(thumbnail);
      expect(result).toMatchObject({ success: { externalPostId: "yt_1", warnings: [] } });
    }),
  );

  it.effect("keeps the video when YouTube refuses the thumbnail, and says so", () =>
    Effect.gen(function* () {
      const { result } = yield* upload({}, { coverMedia: cover, thumbnailStatus: 403 });

      expect(result).toMatchObject({
        success: {
          externalPostId: "yt_1",
          warnings: [expect.stringContaining("thumbnail could not be set")],
        },
      });
    }),
  );

  it.effect("uploads nothing when the thumbnail or the recording date can't be used", () =>
    Effect.gen(function* () {
      const webp = yield* upload({}, { coverMedia: { ...cover, mimeType: "image/webp" } });
      expect(webp.result).toMatchObject({ failure: { kind: "media_rejected" } });
      expect(webp.insert).toBeUndefined();

      const undated = yield* upload({ recordingDate: "last week" });
      expect(undated.result).toMatchObject({ failure: { kind: "content_rejected" } });
      expect(undated.sent).toEqual([]);
    }),
  );
});
