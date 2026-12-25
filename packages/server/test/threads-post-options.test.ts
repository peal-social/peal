import { describe, expect, it } from "@effect/vitest";
import type { ThreadsOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import { jsonReply, publishRecorded } from "./adapter-requests.ts";

const photo = { byteSize: 5, mimeType: "image/jpeg", url: "https://cdn.peal.example/photo.jpg" };

const publish = (
  options: Omit<ThreadsOptions, "platform">,
  post: Partial<Parameters<typeof publishRecorded>[0]> = {},
) =>
  publishRecorded({ ...post, targetOptions: { ...options, platform: "threads" } }, ({ method }) =>
    jsonReply(method === "GET" ? { id: "th_1", status: "FINISHED" } : { id: "th_1" }),
  ).pipe(
    Effect.map(({ result, sent }) => ({
      containers: sent
        .filter(({ method, url }) => method === "POST" && url.pathname.endsWith("/threads"))
        .map(({ fields, url }) => ({ ...Object.fromEntries(url.searchParams), ...fields })),
      result,
      sent,
    })),
  );

describe("Threads post options", () => {
  it.effect("go with the first post of a chain", () =>
    Effect.gen(function* () {
      const { containers } = yield* publish(
        {
          linkAttachment: "https://example.com/menu",
          locationId: "110843418940484",
          replyControl: "followers_only",
          topicTag: "#Coffee",
        },
        { threadParts: ["Second post"] },
      );

      expect(containers).toEqual([
        {
          link_attachment: "https://example.com/menu",
          location_id: "110843418940484",
          media_type: "TEXT",
          reply_control: "followers_only",
          text: "Synthetic post",
          topic_tag: "Coffee",
        },
        { media_type: "TEXT", reply_to_id: "th_1", text: "Second post" },
      ]);
    }),
  );

  it.effect("publishes a ghost post", () =>
    Effect.gen(function* () {
      const { containers } = yield* publish({ isGhostPost: true });
      expect(containers).toEqual([
        { is_ghost_post: "true", media_type: "TEXT", text: "Synthetic post" },
      ]);
    }),
  );

  it.effect("hides one image, or a carousel as a whole", () =>
    Effect.gen(function* () {
      const single = yield* publish({ isSpoilerMedia: true }, { media: [photo] });
      expect(single.containers.map((fields) => fields["is_spoiler_media"])).toEqual(["true"]);

      const carousel = yield* publish({ isSpoilerMedia: true }, { media: [photo, photo] });
      expect(carousel.containers.map((fields) => fields["is_spoiler_media"])).toEqual([
        undefined,
        undefined,
        "true",
      ]);
    }),
  );

  it.effect("sends no option field when none is set", () =>
    Effect.gen(function* () {
      const { containers } = yield* publish({});
      expect(containers).toEqual([{ media_type: "TEXT", text: "Synthetic post" }]);
    }),
  );

  it.effect("refuses a ghost post with a file, a chain or a first comment before posting", () =>
    Effect.gen(function* () {
      for (const post of [
        { media: [photo] },
        { threadParts: ["Second post"] },
        { firstComment: "Hello" },
      ]) {
        const { result, sent } = yield* publish({ isGhostPost: true }, post);
        expect(result).toMatchObject({ failure: { kind: "content_rejected" } });
        expect(sent).toEqual([]);
      }
    }),
  );

  it.live("wait until Threads has prepared each post, text included", () =>
    Effect.gen(function* () {
      let created = 0;
      const checks = new Map<string, number>();
      const { result, sent } = yield* publishRecorded(
        { targetOptions: { platform: "threads" }, threadParts: ["Second post"] },
        ({ method, url }) => {
          const path = url.pathname.replace("/v1.0", "");
          if (method === "POST" && path.endsWith("/threads")) {
            created += 1;
            return jsonReply({ id: `container_${String(created)}` });
          }
          if (method === "GET" && path.startsWith("/container_")) {
            const count = (checks.get(path) ?? 0) + 1;
            checks.set(path, count);
            return jsonReply({ id: path.slice(1), status: count < 2 ? "IN_PROGRESS" : "FINISHED" });
          }

          return jsonReply({ id: `post_${String(created)}` });
        },
      );

      expect(result).toMatchObject({ success: { threadIds: ["post_1", "post_2"], warnings: [] } });
      expect(
        sent.map(({ method, url }) => `${method} ${url.pathname.split("/").at(-1) ?? ""}`),
      ).toEqual([
        "POST threads",
        "GET container_1",
        "GET container_1",
        "POST threads_publish",
        "POST threads",
        "GET container_2",
        "GET container_2",
        "POST threads_publish",
        "GET post_1",
      ]);
    }),
  );
});
