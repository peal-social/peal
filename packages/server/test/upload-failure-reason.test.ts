import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import { uploadBinaryPut } from "../src/adapters/social/MediaFetch.ts";
import { classifyDistilledError } from "../src/adapters/social/SocialAdapter.ts";
import { makeTikTokAdapter } from "../src/adapters/social/TikTokAdapter.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";

const TIMED_OUT = "Outbound request timed out after 10000ms";
const LINKEDIN_UPLOAD =
  "https://www.linkedin.com/dms-uploads/sp/v2/D4E/uploaded-image/B01?ca=vector_feedshare&ut=1SYNTHETIC";
const TIKTOK_UPLOAD =
  "https://open-upload.tiktokapis.com/video/?upload_id=67890&upload_token=XzaSYNTHETIC";
const YOUTUBE_UPLOAD =
  "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=ABPSYNTHETIC";

const timedOut = (request: HttpClientRequest.HttpClientRequest) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({ description: TIMED_OUT, request }),
  });

const expectNoAddress = (reason: string) => {
  expect(reason).toContain(TIMED_OUT);
  expect(reason).not.toContain("https://");
  expect(reason).not.toContain("SYNTHETIC");
};

describe("failure reasons of uploads to a network", () => {
  it.effect("a LinkedIn upload says what went wrong, without its signed address", () =>
    Effect.gen(function* () {
      const failure = yield* uploadBinaryPut(
        HttpClient.make((request) => Effect.fail(timedOut(request))),
        "linkedin",
        LINKEDIN_UPLOAD,
        new Uint8Array(3),
        "image/png",
      ).pipe(Effect.flip);

      expect(failure.kind).toBe("pre_publish_error");
      expectNoAddress(failure.reason);
    }),
  );

  it.effect("a TikTok upload says what went wrong, without its signed address", () =>
    Effect.gen(function* () {
      const video = "v".repeat(1024);
      const tikTokHttp = PublicHttpFake((request) => {
        const url = new URL(request.url);
        if (url.hostname === "cdn.peal.example") {
          return { body: video, status: 200 };
        }
        if (url.hostname === "open-upload.tiktokapis.com") {
          return Effect.fail(timedOut(request));
        }
        const data = url.pathname.includes("video/init")
          ? { publish_id: "tt_pub_reason", upload_url: TIKTOK_UPLOAD }
          : { privacy_level_options: ["PUBLIC_TO_EVERYONE"] };

        return { body: JSON.stringify({ data, error: { code: "ok", message: "" } }), status: 200 };
      });
      const failure = yield* Effect.gen(function* () {
        const publicHttp = yield* PublicHttp;
        const httpClient = yield* HttpClient.HttpClient;
        const adapter = makeTikTokAdapter(publicHttp, httpClient, { uploadMode: "file_upload" });

        return yield* adapter
          .publish({
            credentials: {
              accessToken: Redacted.make("tok_synthetic"),
              externalAccountId: "tt_reason",
              handle: "@northwind",
            },
            media: [
              {
                byteSize: video.length,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/clip.mp4",
              },
            ],
            targetOptions: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
            text: "Upload that times out",
          })
          .pipe(Effect.flip);
      }).pipe(Effect.provide(tikTokHttp));

      expect(failure.kind).toBe("network_error");
      expectNoAddress(failure.reason);
    }),
  );

  it("a network's own client says what went wrong, without the address it called", () => {
    const failure = classifyDistilledError(
      "youtube",
      timedOut(HttpClientRequest.put(YOUTUBE_UPLOAD)),
    );

    expect(failure.kind).toBe("network_error");
    expectNoAddress(failure.reason);
  });
});
