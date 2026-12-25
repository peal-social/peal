import { describe, expect, it } from "@effect/vitest";
import type { InstagramOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import { jsonReply, publishRecorded } from "./adapter-requests.ts";

const photo = { byteSize: 5, mimeType: "image/jpeg", url: "https://cdn.peal.example/photo.jpg" };
const video = { byteSize: 9, mimeType: "video/mp4", url: "https://cdn.peal.example/video.mp4" };

const publish = (
  options: Omit<InstagramOptions, "platform">,
  media: ReadonlyArray<typeof photo>,
  coverMedia?: typeof photo,
) =>
  publishRecorded(
    {
      ...(coverMedia !== undefined ? { coverMedia } : {}),
      media,
      targetOptions: { ...options, platform: "instagram" },
    },
    ({ method, url }) => {
      if (method === "GET") {
        return jsonReply({ id: "ig_1", status_code: "FINISHED" });
      }

      return jsonReply({ id: url.pathname.endsWith("/media_publish") ? "ig_1" : "container_1" });
    },
  ).pipe(
    Effect.map(({ result, sent }) => ({
      containers: sent
        .filter(({ method, url }) => method === "POST" && url.pathname.endsWith("/media"))
        .map(({ fields }) => fields),
      result,
      sent,
    })),
  );

describe("Instagram Reel and collaborator options", () => {
  it.effect("sends every Reel option with the video", () =>
    Effect.gen(function* () {
      const { containers } = yield* publish(
        {
          audioName: "Northstar theme",
          collaborators: ["@partner", "studio"],
          thumbOffsetMs: 1500,
          trialReel: "performance",
        },
        [video],
        photo,
      );

      expect(containers).toEqual([
        {
          audio_name: "Northstar theme",
          caption: "Synthetic post",
          collaborators: ["partner", "studio"],
          cover_url: photo.url,
          media_type: "REELS",
          share_to_feed: true,
          thumb_offset: "1500",
          trial_params: { graduation_strategy: "SS_PERFORMANCE" },
          video_url: video.url,
        },
      ]);
    }),
  );

  it.effect("leaves a trial to the person when it is manual", () =>
    Effect.gen(function* () {
      const { containers } = yield* publish({ trialReel: "manual" }, [video]);
      expect(containers[0]?.["trial_params"]).toEqual({ graduation_strategy: "MANUAL" });
    }),
  );

  it.effect("invites collaborators to a photo, and to a carousel as a whole", () =>
    Effect.gen(function* () {
      const single = yield* publish({ collaborators: ["partner"] }, [photo]);
      expect(single.containers.map((fields) => fields["collaborators"])).toEqual([["partner"]]);

      const carousel = yield* publish({ collaborators: ["partner"] }, [photo, photo]);
      expect(carousel.containers.map((fields) => fields["collaborators"])).toEqual([
        undefined,
        undefined,
        ["partner"],
      ]);
    }),
  );

  it.effect("sends none of these fields when nothing is set", () =>
    Effect.gen(function* () {
      const { containers } = yield* publish({}, [video]);
      expect(containers).toEqual([
        {
          caption: "Synthetic post",
          media_type: "REELS",
          share_to_feed: true,
          video_url: video.url,
        },
      ]);
    }),
  );

  it.effect("never publishes a trial, or a cover Instagram can't use, as a normal post", () =>
    Effect.gen(function* () {
      const trialPhoto = yield* publish({ trialReel: "manual" }, [photo]);
      expect(trialPhoto.result).toMatchObject({ failure: { kind: "content_rejected" } });
      expect(trialPhoto.sent).toEqual([]);

      for (const cover of [
        { ...photo, mimeType: "image/png" },
        { ...photo, byteSize: 8 * 1024 * 1024 + 1 },
      ]) {
        const { result, sent } = yield* publish({}, [video], cover);
        expect(result).toMatchObject({ failure: { kind: "media_rejected" } });
        expect(sent).toEqual([]);
      }
    }),
  );
});
