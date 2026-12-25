import { describe, expect, it } from "@effect/vitest";
import { rulesFor } from "@peal/shared/PostText";
import type { FacebookOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import { jsonReply, publishRecorded } from "./adapter-requests.ts";

type Media = NonNullable<Parameters<typeof publishRecorded>[0]["media"]>;

const photo = { byteSize: 5, mimeType: "image/jpeg", url: "https://cdn.peal.example/photo.jpg" };
const video = { byteSize: 9, mimeType: "video/mp4", url: "https://cdn.peal.example/video.mp4" };

const publish = (
  options: Omit<FacebookOptions, "platform">,
  media: Media,
  { failOn, firstComment }: { readonly failOn?: string; readonly firstComment?: string } = {},
) =>
  publishRecorded(
    {
      ...(firstComment !== undefined ? { firstComment } : {}),
      media,
      targetOptions: { ...options, platform: "facebook" },
    },
    ({ fields, url }) => {
      if (failOn !== undefined && url.pathname.includes(failOn)) {
        return { body: "{}", status: 503 };
      }
      if (url.hostname === "rupload.facebook.com") {
        return jsonReply({ success: failOn !== "unreadable-video" });
      }
      if (url.pathname.endsWith("/photos")) {
        return jsonReply({ id: "photo_1" });
      }
      if (url.pathname.endsWith("/comments")) {
        return jsonReply({ id: "comment_1" });
      }
      if (fields["upload_phase"] === "start") {
        return jsonReply({ upload_url: "https://rupload.facebook.com/x", video_id: "video_1" });
      }

      return url.pathname.endsWith("/video_reels")
        ? jsonReply({ success: true })
        : jsonReply({ post_id: 777, success: true });
    },
  ).pipe(
    Effect.map(({ result, sent }) => ({
      result,
      steps: sent.map(({ fields, headers, url }) => ({
        ...fields,
        ...(headers["file_url"] !== undefined ? { file_url: headers["file_url"] } : {}),
        to: url.pathname.replace(/^.*\/v\d+\.\d+\//u, ""),
      })),
    })),
  );

describe("Facebook post formats", () => {
  it.effect("publishes a photo as a story, from an unpublished photo", () =>
    Effect.gen(function* () {
      const { result, steps } = yield* publish({ format: "story" }, [photo]);

      expect(steps).toMatchObject([
        { published: false, to: "acct_1/photos", url: photo.url },
        { photo_id: "photo_1", to: "acct_1/photo_stories" },
      ]);
      expect(steps).toHaveLength(2);
      expect(result).toMatchObject({ success: { externalPostId: "777", warnings: [] } });
    }),
  );

  it.effect("publishes a video as a story, once Facebook has read it", () =>
    Effect.gen(function* () {
      const { result, steps } = yield* publish({ format: "story" }, [video], {
        firstComment: "Hello",
      });

      expect(steps).toMatchObject([
        { to: "acct_1/video_stories", upload_phase: "start" },
        { file_url: video.url, to: "video_1" },
        { to: "acct_1/video_stories", upload_phase: "finish", video_id: "video_1" },
      ]);
      expect(steps).toHaveLength(3);
      expect(result).toMatchObject({
        success: {
          externalPostId: "777",
          warnings: [expect.stringContaining("left out the first comment")],
        },
      });
    }),
  );

  it.effect("publishes a reel with its text, title and first comment", () =>
    Effect.gen(function* () {
      const { result, steps } = yield* publish(
        { format: "reel", videoTitle: " Launch " },
        [video],
        { firstComment: "Hello" },
      );

      expect(steps).toMatchObject([
        { to: "acct_1/video_reels", upload_phase: "start" },
        { file_url: video.url, to: "video_1" },
        {
          description: "Synthetic post",
          title: "Launch",
          to: "acct_1/video_reels",
          upload_phase: "finish",
          video_id: "video_1",
          video_state: "PUBLISHED",
        },
        { message: "Hello", to: "video_1/comments" },
      ]);
      expect(result).toMatchObject({
        success: {
          externalPostId: "video_1",
          firstCommentId: "comment_1",
          permalink: "https://www.facebook.com/reel/video_1",
        },
      });
    }),
  );

  it.effect("keeps feed posts as they were", () =>
    Effect.gen(function* () {
      const { steps } = yield* publish({ format: "feed" }, [video]);
      expect(steps.map(({ to }) => to)).toEqual(["acct_1/videos"]);
    }),
  );

  it.effect("refuses files a story or reel can't hold, before calling Facebook", () =>
    Effect.gen(function* () {
      const refused = [
        yield* publish({ format: "reel" }, [photo]),
        yield* publish({ format: "reel" }, [video, video]),
        yield* publish({ format: "story" }, []),
        yield* publish({ format: "story" }, [photo, photo]),
      ];
      for (const { result, steps } of refused) {
        expect(result).toMatchObject({ failure: { kind: "media_rejected" } });
        expect(steps).toEqual([]);
      }
    }),
  );

  it.effect("tries again later when the upload fails, and never when publishing does", () =>
    Effect.gen(function* () {
      const upload = yield* publish({ format: "reel" }, [video], { failOn: "video-upload" });
      expect(upload.result).toMatchObject({ failure: { kind: "pre_publish_error" } });

      const unread = yield* publish({ format: "reel" }, [video], { failOn: "unreadable-video" });
      expect(unread.result).toMatchObject({ failure: { kind: "pre_publish_error" } });
      expect(unread.steps).toHaveLength(2);

      const story = yield* publish({ format: "story" }, [photo], { failOn: "photo_stories" });
      expect(story.result).toMatchObject({ failure: { kind: "network_error" } });
    }),
  );

  it("takes a second part as the first comment of a reel, like a feed post", () => {
    const followUps = (format: "reel" | "story") =>
      rulesFor("facebook", { format, platform: "facebook" }).followUps?.kind;
    expect(followUps("reel")).toBe("comment");
    expect(followUps("story")).toBeUndefined();
  });
});
