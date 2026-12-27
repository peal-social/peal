import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { jsonReply, publishRecorded } from "./adapter-requests.ts";

const UPLOADS = "https://upload.linkedin.example";
const VIDEO = "0123456789ab";

const published = {
  body: "",
  headers: { "x-restli-id": "urn:li:share:1" },
  status: 201,
};

const attachment = (
  name: string,
  { altText, mimeType }: { readonly altText: string; readonly mimeType: string },
) => ({
  altText,
  byteSize: VIDEO.length,
  mimeType,
  url: `https://cdn.peal.example/${name}`,
});

describe("LinkedIn uploads", () => {
  it.effect("sends each part of a video its own bytes, and lists the parts in order", () =>
    Effect.gen(function* () {
      const { result, sent } = yield* publishRecorded(
        {
          media: [attachment("launch.mp4", { altText: "Launch", mimeType: "video/mp4" })],
          targetOptions: { platform: "linkedin" },
        },
        ({ method, url }) => {
          if (method === "GET") {
            return { body: VIDEO, headers: { "content-type": "video/mp4" }, status: 200 };
          }
          if (method === "PUT") {
            return { body: "", headers: { etag: `etag-${url.pathname.slice(1)}` }, status: 200 };
          }
          if (url.search.includes("initializeUpload")) {
            return jsonReply({
              value: {
                uploadInstructions: [
                  { firstByte: 0, lastByte: 7, uploadUrl: `${UPLOADS}/first` },
                  // LinkedIn may name a range that ends past the file.
                  { firstByte: 8, lastByte: 15, uploadUrl: `${UPLOADS}/second` },
                ],
                uploadToken: "token-1",
                video: "urn:li:video:1",
              },
            });
          }
          return url.search.includes("finalizeUpload") ? jsonReply({}) : published;
        },
      );

      expect(result).toMatchObject({ success: { externalPostId: "urn:li:share:1" } });
      expect(
        Object.fromEntries(
          sent
            .filter(({ method }) => method === "PUT")
            .map(({ text, url }) => [url.pathname, text]),
        ),
      ).toEqual({ "/first": "01234567", "/second": "89ab" });
      expect(
        sent.find(({ url }) => url.search.includes("finalizeUpload"))?.fields[
          "finalizeUploadRequest"
        ],
      ).toEqual({
        uploadedPartIds: ["etag-first", "etag-second"],
        uploadToken: "token-1",
        video: "urn:li:video:1",
      });
      expect(sent.at(-1)?.fields["content"]).toEqual({
        media: { id: "urn:li:video:1", title: "Launch" },
      });
    }),
  );

  it.effect("keeps several pictures in the order of the post, each with its own alt text", () =>
    Effect.gen(function* () {
      const names = ["one", "two", "three", "four"];
      let started = 0;
      const { sent } = yield* publishRecorded(
        {
          media: names.map((name) =>
            attachment(`${name}.png`, { altText: `Alt ${name}`, mimeType: "image/png" }),
          ),
          targetOptions: { platform: "linkedin" },
        },
        ({ method, url }) => {
          if (method === "GET") {
            return { body: url.pathname, headers: { "content-type": "image/png" }, status: 200 };
          }
          if (method === "PUT") {
            return { body: "", status: 201 };
          }
          if (url.search.includes("initializeUpload")) {
            started += 1;

            return jsonReply({
              value: {
                image: `urn:li:image:${String(started)}`,
                uploadUrl: `${UPLOADS}/${String(started)}`,
              },
            });
          }
          return published;
        },
      );

      // Which picture LinkedIn stored under each ID, whatever order the uploads ran in.
      const stored = new Map(
        sent
          .filter(({ method }) => method === "PUT")
          .map(({ text, url }) => [`urn:li:image:${url.pathname.slice(1)}`, text]),
      );
      const content = JSON.stringify(sent.at(-1)?.fields["content"]);
      const shown = [...content.matchAll(/"altText":"(?<alt>[^"]*)","id":"(?<id>[^"]*)"/gu)].map(
        ({ groups }) => [groups?.["alt"], stored.get(groups?.["id"] ?? "")],
      );

      expect(shown).toEqual(names.map((name) => [`Alt ${name}`, `/${name}.png`]));
    }),
  );
});
