import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  SchedulePost,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { parseProposedDailyBudgetCents } from "../src/adapters/ads/AdAdapter.ts";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { extractBlueskyFacets } from "../src/adapters/social/BlueskyAdapter.ts";
import { fetchMediaBytes } from "../src/adapters/social/MediaFetch.ts";
import {
  SocialAdapterRegistry,
  classifyDistilledError,
} from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import {
  TokenVault,
  TokenVaultLive,
  decryptSecret,
  encryptSecret,
} from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import {
  signStripeWebhookPayload,
  verifyStripeWebhookSignature,
} from "../src/billing/StripeWebhook.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  MediaStorage,
  MediaStorageMemory,
  isSafeMediaObjectKey,
} from "../src/media/MediaStorage.ts";
import { PublicHttpFake, validateOutboundUrl } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { isHostOrSubdomain, matchesRoute } from "./mock-url.ts";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

const bskySegmentGen = gen.constantFrom(
  "Ship ",
  "🚀 ",
  "👩🏽‍💻 ",
  "日本語 ",
  "https://peal.social/docs",
  "https://peal.social/launch.",
  "http://example.org/a?x=1!",
  "#Peal",
  "#Effect4",
  "#123",
  "text",
  "\n",
);

const bskyTextGen = gen
  .array(bskySegmentGen, { maxLength: 12, minLength: 0 })
  .map((parts) => parts.join(""));

const privateIpv4Gen = gen.oneOf(
  gen
    .tuple(
      gen.int({ max: 255, min: 0 }),
      gen.int({ max: 255, min: 0 }),
      gen.int({ max: 255, min: 0 }),
    )
    .map(
      ([secondOctet, thirdOctet, fourthOctet]) =>
        `10.${String(secondOctet)}.${String(thirdOctet)}.${String(fourthOctet)}`,
    ),
  gen
    .tuple(
      gen.int({ max: 255, min: 0 }),
      gen.int({ max: 255, min: 0 }),
      gen.int({ max: 255, min: 0 }),
    )
    .map(
      ([secondOctet, thirdOctet, fourthOctet]) =>
        `127.${String(secondOctet)}.${String(thirdOctet)}.${String(fourthOctet)}`,
    ),
  gen
    .tuple(gen.int({ max: 255, min: 0 }), gen.int({ max: 255, min: 0 }))
    .map(([thirdOctet, fourthOctet]) => `169.254.${String(thirdOctet)}.${String(fourthOctet)}`),
  gen
    .tuple(
      gen.int({ max: 31, min: 16 }),
      gen.int({ max: 255, min: 0 }),
      gen.int({ max: 255, min: 0 }),
    )
    .map(
      ([secondOctet, thirdOctet, fourthOctet]) =>
        `172.${String(secondOctet)}.${String(thirdOctet)}.${String(fourthOctet)}`,
    ),
  gen
    .tuple(gen.int({ max: 255, min: 0 }), gen.int({ max: 255, min: 0 }))
    .map(([thirdOctet, fourthOctet]) => `192.168.${String(thirdOctet)}.${String(fourthOctet)}`),
  gen
    .tuple(
      gen.int({ max: 127, min: 64 }),
      gen.int({ max: 255, min: 0 }),
      gen.int({ max: 255, min: 0 }),
    )
    .map(
      ([secondOctet, thirdOctet, fourthOctet]) =>
        `100.${String(secondOctet)}.${String(thirdOctet)}.${String(fourthOctet)}`,
    ),
);

const publishPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    postId: Schema.String,
    targets: Schema.Array(
      Schema.Struct({
        media: Schema.Array(Schema.Struct({ mimeType: Schema.String, url: Schema.String })),
        platform: Schema.Literals(["x", "bluesky", "threads", "youtube"]),
        socialAccountId: Schema.String,
        targetId: Schema.String,
        text: Schema.String,
      }),
    ),
    workspaceId: Schema.String,
  }),
);

describe("Wave 5 — Tear property-based fuzz tests for adapters, crypto & SSRF", () => {
  propTest(
    "extractBlueskyFacets always emits ordered, non-overlapping, valid UTF-8 byte spans",
    property(bskyTextGen, (text) => {
      const encoded = utf8Encoder.encode(text);
      const facets = extractBlueskyFacets(text);
      let prevEnd = 0;

      for (const facet of facets) {
        expect(facet.index.byteStart).toBeGreaterThanOrEqual(prevEnd);
        expect(facet.index.byteEnd).toBeGreaterThan(facet.index.byteStart);
        expect(facet.index.byteEnd).toBeLessThanOrEqual(encoded.byteLength);

        const slice = utf8Decoder.decode(
          encoded.subarray(facet.index.byteStart, facet.index.byteEnd),
        );
        const feature = facet.features[0];
        expect(feature).toBeDefined();
        if (feature?.$type === "app.bsky.richtext.facet#link") {
          expect(slice).toBe(feature.uri);
        } else if (feature?.$type === "app.bsky.richtext.facet#tag") {
          expect(slice).toBe(`#${feature.tag}`);
        }

        prevEnd = facet.index.byteEnd;
      }
    }),
  );

  propTest(
    "parseProposedDailyBudgetCents converts unambiguous dollar strings exactly and fails closed on ambiguous text",
    property(
      gen.record({
        cents: gen.int({ max: 99, min: 0 }),
        dollars: gen.int({ max: 10_000, min: 0 }),
        suffix: gen.constantFrom("", "/day", " / day", " USD", " per day"),
      }),
      async ({ cents, dollars, suffix }) => {
        const expected = dollars * 100 + cents;
        const formatted =
          cents === 0
            ? `$${String(dollars)}${suffix}`
            : `$${String(dollars)}.${String(cents).padStart(2, "0")}${suffix}`;

        const parsed = await Effect.runPromise(
          parseProposedDailyBudgetCents("meta", undefined, formatted),
        );
        expect(parsed).toBe(expected);

        const ambiguous = await Effect.runPromiseExit(
          parseProposedDailyBudgetCents(
            "google",
            undefined,
            `$${String(dollars)} -> $${String(dollars + 10)}`,
          ),
        );
        expect(Exit.isFailure(ambiguous)).toBe(true);
      },
    ),
  );

  propTest(
    "TokenVault encryptSecret/decryptSecret round-trips UTF-8 payloads and fails closed on bit-flips",
    property(
      gen.record({
        masterKey: gen.string({ maxLength: 48, minLength: 16 }),
        plaintext: bskyTextGen,
      }),
      async ({ masterKey, plaintext }) => {
        const cipherA = await Effect.runPromise(encryptSecret(masterKey, plaintext));
        const cipherB = await Effect.runPromise(encryptSecret(masterKey, plaintext));
        expect(cipherA).not.toBe(cipherB);

        const decrypted = await Effect.runPromise(decryptSecret(masterKey, cipherA));
        expect(decrypted).toBe(plaintext);

        const lastChar = cipherA.at(-1) === "A" ? "B" : "A";
        const tampered = `${cipherA.slice(0, -1)}${lastChar}`;
        const tamperedExit = await Effect.runPromiseExit(decryptSecret(masterKey, tampered));
        expect(Exit.isFailure(tamperedExit)).toBe(true);
      },
    ),
  );

  propTest(
    "validateOutboundUrl always blocks generated private IPv4 ranges and trailing-dot/IPv6-mapped variants",
    property(privateIpv4Gen, async (ip) => {
      const direct = await Effect.runPromiseExit(validateOutboundUrl(`https://${ip}/hook`));
      const mapped6 = await Effect.runPromiseExit(
        validateOutboundUrl(`https://[::ffff:${ip}]/hook`),
      );
      const dotLocal = await Effect.runPromiseExit(validateOutboundUrl("https://localhost./hook"));
      const metadataDot = await Effect.runPromiseExit(
        validateOutboundUrl("https://metadata.google.internal./computeMetadata/v1/"),
      );

      expect(Exit.isFailure(direct)).toBe(true);
      expect(Exit.isFailure(mapped6)).toBe(true);
      expect(Exit.isFailure(dotLocal)).toBe(true);
      expect(Exit.isFailure(metadataDot)).toBe(true);
    }),
  );

  propTest(
    "Stripe webhook HMAC-SHA256 verifies valid signatures and rejects payload tampering, stale timestamps, or malformed headers",
    property(
      gen.record({
        body: bskyTextGen,
        secret: gen.string({ maxLength: 32, minLength: 10 }),
        timestampSec: gen.int({ max: 1_900_000_000, min: 1_700_000_000 }),
      }),
      async ({ body, secret, timestampSec }) => {
        const header = await Effect.runPromise(
          signStripeWebhookPayload(body, { secret, timestampSeconds: timestampSec }),
        );

        const ok = await Effect.runPromise(
          verifyStripeWebhookSignature(body, {
            signatureHeader: header,
            secret,
            nowMs: (timestampSec + 60) * 1000,
          }),
        );
        expect(ok.valid).toBe(true);

        const tampered = await Effect.runPromise(
          verifyStripeWebhookSignature(`${body}x`, {
            signatureHeader: header,
            secret,
            nowMs: (timestampSec + 60) * 1000,
          }),
        );
        expect(tampered.valid).toBe(false);

        const replayed = await Effect.runPromise(
          verifyStripeWebhookSignature(body, {
            signatureHeader: header,
            secret,
            nowMs: (timestampSec + 301) * 1000,
          }),
        );
        expect(replayed.valid).toBe(false);

        const malformedTs = await Effect.runPromise(
          verifyStripeWebhookSignature(body, {
            signatureHeader: header.replace(
              `t=${String(timestampSec)}`,
              `t=${String(timestampSec)}abc`,
            ),
            secret,
            nowMs: (timestampSec + 60) * 1000,
          }),
        );
        expect(malformedTs.valid).toBe(false);
      },
    ),
  );

  propTest(
    "isSafeMediaObjectKey enforces workspace containment, rejects traversal/control/surrogate fuzz inputs, and round-trips encoded download paths",
    property(
      gen.oneOf(
        gen
          .record({
            segments: gen.array(
              gen.constantFrom(
                "media",
                "med_1",
                "hero.png",
                "v1.2..draft.png",
                "café photo.png",
                "a+b.png",
                "a!b(c)*d'e.png",
                "日本語.mp4",
                "foo%20bar.png",
              ),
              { maxLength: 4, minLength: 1 },
            ),
            workspaceId: gen.constantFrom("ws_alpha", "ws-2", "ws_99"),
          })
          .map(({ segments, workspaceId }) => ({
            candidate: `workspaces/${workspaceId}/${segments.join("/")}`,
            workspaceId,
          })),
        gen
          .record({
            extraSegments: gen.array(
              gen.constantFrom(
                "media",
                "hero.png",
                ".",
                "..",
                "",
                " ",
                "%2e",
                "%2e%2e",
                "%252e%252e",
                "%25%32%65%25%32%65",
                "med%2fsecret",
                "med%5csecret",
                "hero.png?x=1",
                "hero.png#frag",
                "hero.png%3fx=1",
                "hero.png%23frag",
                "a\\b",
                "hero\r\n.png",
                "hero\u0000.png",
                "hero\u0085.png",
                "hero\u2028.png",
                "hero\ud800.png",
                "%ZZ",
                "..%20",
                "a".repeat(1025),
              ),
              { maxLength: 3, minLength: 1 },
            ),
            prefix: gen.constantFrom(
              "workspaces",
              "/workspaces",
              "./workspaces",
              " workspaces",
              "backups",
            ),
            suffix: gen.constantFrom("", "/", " ", "\r\n", "\u0085", "?x=1", "#h"),
            workspaceId: gen.constantFrom("ws_alpha", "ws_other", "..", "ws bad", ""),
          })
          .map(({ extraSegments, prefix, suffix, workspaceId }) => ({
            candidate: `${prefix}/${workspaceId}/${extraSegments.join("/")}${suffix}`,
            workspaceId,
          })),
      ),
      async ({ candidate, workspaceId }, cx) => {
        const ok = isSafeMediaObjectKey(candidate);
        cx.collect(ok ? "safe" : "rejected");

        if (ok) {
          expect(candidate.isWellFormed(), "accepted key must be well-formed UTF-16").toBe(true);
          expect(
            utf8Encoder.encode(candidate).byteLength,
            "accepted key must fit S3 1024-byte limit",
          ).toBeLessThanOrEqual(1024);
          expect(candidate, "accepted key must be trimmed").toBe(candidate.trim());
          expect(
            /[\u0000-\u001f\u007f-\u009f\u2028\u2029\\?#]/u.test(candidate),
            "accepted key must exclude controls/backslash/query/fragment",
          ).toBe(false);
          const segments = candidate.split("/");
          expect(segments[0], "accepted key must start with workspaces").toBe("workspaces");
          expect(segments.length, "accepted key must have >= 3 segments").toBeGreaterThanOrEqual(3);
          for (const seg of segments) {
            expect(seg.trim(), "no empty segment").not.toBe("");
            expect(seg.trim(), "no dot segment").not.toBe(".");
            expect(seg.trim(), "no dotdot segment").not.toBe("..");
          }

          expect(
            isSafeMediaObjectKey(candidate, workspaceId),
            "matching expectedWorkspaceId must succeed",
          ).toBe(true);
          expect(
            isSafeMediaObjectKey(candidate, `${workspaceId}_different`),
            "mismatched expectedWorkspaceId must fail",
          ).toBe(false);

          const downloadUrl = await Effect.runPromise(
            Effect.gen(function* () {
              const storage = yield* MediaStorage;
              return yield* storage.presignDownload(candidate, 300);
            }).pipe(Effect.provide(MediaStorageMemory)),
          );
          const parsed = new URL(downloadUrl);
          const decodedSegments = parsed.pathname
            .replace(/^\/download\//, "")
            .split("/")
            .map((seg) => decodeURIComponent(seg));
          expect(decodedSegments, "presigned URL path must decode back to exact objectKey").toEqual(
            segments,
          );
        } else {
          const exit = await Effect.runPromiseExit(
            Effect.gen(function* () {
              const storage = yield* MediaStorage;
              return yield* storage.presignDownload(candidate, 300);
            }).pipe(Effect.provide(MediaStorageMemory)),
          );
          expect(Exit.isFailure(exit), "unsafe key must fail presignDownload").toBe(true);
        }
      },
    ),
  );
});

describe("Wave 5 — Adapter & PostDispatchWorker bug regressions", () => {
  it.live(
    "blocks SSRF media URLs & oversized Content-Length, polls Bluesky video, and fixes Threads/YouTube/X/classifier edge cases",
    () =>
      Effect.gen(function* () {
        let bskyStatusChecks = 0;
        let ytUploadedTitle = "";
        let threadsPubCount = 0;

        const fakeHttp = PublicHttpFake((request) => {
          const parsedUrl = new URL(request.url);
          if (request.url === "https://cdn.peal.example/huge.mp4") {
            return {
              body: "small",
              headers: { "content-length": String(250 * 1024 * 1024) },
              status: 200,
            };
          }

          if (request.url.startsWith("https://cdn.peal.example/")) {
            return { body: "binary-bytes", headers: { "content-type": "video/mp4" }, status: 200 };
          }

          if (request.url === "https://plc.directory/did:plc:northwind") {
            return {
              body: JSON.stringify({
                id: "did:plc:northwind",
                service: [
                  {
                    id: "#atproto_pds",
                    serviceEndpoint: "https://morel.us-east.host.bsky.network",
                    type: "AtprotoPersonalDataServer",
                  },
                ],
              }),
              status: 200,
            };
          }

          if (request.url.includes("com.atproto.server.getServiceAuth")) {
            return { body: JSON.stringify({ token: "bsky_service_jwt" }), status: 200 };
          }

          if (request.url.includes("app.bsky.video.uploadVideo")) {
            return {
              body: JSON.stringify({ jobId: "bsky_job_1", state: "JOB_STATE_PROCESSING" }),
              status: 200,
            };
          }

          if (request.url.includes("app.bsky.video.getJobStatus")) {
            bskyStatusChecks += 1;
            if (bskyStatusChecks === 1) {
              return {
                body: JSON.stringify({
                  jobStatus: { jobId: "bsky_job_1", state: "JOB_STATE_PROCESSING" },
                }),
                status: 200,
              };
            }
            if (request.url.includes("bsky_job_fail")) {
              return {
                body: JSON.stringify({
                  jobStatus: { jobId: "bsky_job_fail", state: "JOB_STATE_FAILED" },
                }),
                status: 200,
              };
            }
            return {
              body: JSON.stringify({
                jobStatus: {
                  blob: {
                    $type: "blob",
                    mimeType: "video/mp4",
                    ref: { $link: "bafkreivid" },
                    size: 12,
                  },
                  jobId: "bsky_job_1",
                  state: "JOB_STATE_COMPLETED",
                },
              }),
              status: 200,
            };
          }

          if (request.url.includes("com.atproto.repo.createRecord")) {
            return {
              body: JSON.stringify({
                cid: "bafyreivid1",
                uri: "at://did:plc:northwind/app.bsky.feed.post/3kvid1",
              }),
              status: 200,
            };
          }

          if (
            matchesRoute(parsedUrl, { host: "graph.threads.net", pathFragment: "/threads_publish" })
          ) {
            threadsPubCount += 1;
            return {
              body: JSON.stringify({ id: `th_id_${String(threadsPubCount)}` }),
              status: 200,
            };
          }

          if (matchesRoute(parsedUrl, { host: "graph.threads.net", pathFragment: "/threads" })) {
            return { body: JSON.stringify({ id: "th_cont_1" }), status: 200 };
          }

          if (matchesRoute(parsedUrl, { host: "graph.threads.net", pathFragment: "/th_cont_1" })) {
            return {
              body: JSON.stringify({ id: "th_cont_1", status: "FINISHED" }),
              status: 200,
            };
          }

          if (
            isHostOrSubdomain(parsedUrl, "googleapis.com") &&
            parsedUrl.pathname.includes("videos") &&
            request.method === "POST"
          ) {
            const decodedBody =
              request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";
            ytUploadedTitle = decodedBody;
            return {
              body: "",
              headers: {
                location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=yt_u1",
              },
              status: 200,
            };
          }

          if (request.url.includes("upload_id=yt_u1") && request.method === "PUT") {
            return { body: JSON.stringify({ id: "yt_vid_99" }), status: 200 };
          }

          if (request.url.includes("api.x.com/2/media/upload")) {
            return { body: JSON.stringify({ data: { id: "x_img_1" } }), status: 200 };
          }

          if (request.url.includes("api.x.com/2/tweets") && request.method === "POST") {
            return {
              body: JSON.stringify({ data: { id: "tw_media_only_1", text: "" } }),
              status: 201,
            };
          }

          return { body: "{}", status: 200 };
        });

        const layer = SocialAdapterRegistryLive.pipe(Layer.provideMerge(fakeHttp));

        yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          const registry = yield* SocialAdapterRegistry;
          const credentials = {
            accessToken: Redacted.make("tok_1"),
            externalAccountId: "did:plc:northwind",
            handle: "@northwind",
          };

          // BUG-031: SSRF & oversized Content-Length rejected in fetchMediaBytes
          const ssrfExit = yield* Effect.exit(
            fetchMediaBytes(http, "x", "http://169.254.169.254/latest/meta-data"),
          );
          expect(Exit.isFailure(ssrfExit)).toBe(true);

          const hugeExit = yield* Effect.exit(
            fetchMediaBytes(http, "x", "https://cdn.peal.example/huge.mp4"),
          );
          expect(Exit.isFailure(hugeExit)).toBe(true);

          // BUG-032: Bluesky video polls until blob is ready
          const bsky = registry.get("bluesky");
          const bskyVideo = yield* bsky.publish({
            credentials: credentials,
            media: [
              { byteSize: 12, mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" },
            ],
            targetOptions: { platform: "bluesky" },
            text: "🚀 Launch https://peal.social #Peal",
          });
          expect(bskyStatusChecks).toBe(2);
          expect(bskyVideo.externalPostId).toContain("3kvid1");

          // BUG-033: Threads firstCommentId tracks actual firstComment, not threadParts[0]
          const threads = registry.get("threads");
          const thThread = yield* threads.publish({
            credentials: credentials,
            firstComment: "Link in reply",
            media: [],
            targetOptions: { platform: "threads" },
            text: "1/ Root",
            threadParts: ["2/ Middle"],
          });
          expect(thThread.threadIds).toEqual(["th_id_1", "th_id_2", "th_id_3"]);
          expect(thThread.firstCommentId).toBe("th_id_3");

          // BUG-033: YouTube leading newline falls back cleanly to "Untitled Video"
          const yt = registry.get("youtube");
          const ytRes = yield* yt.publish({
            credentials: credentials,
            media: [
              { byteSize: 12, mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" },
            ],
            targetOptions: { platform: "youtube" },
            text: "   \n  ",
          });
          expect(ytRes.externalPostId).toBe("yt_vid_99");
          expect(ytUploadedTitle).toContain("Untitled Video");

          // BUG-033: X allows media-only posts and rejects completely empty posts
          const xAdapter = registry.get("x");
          const xMediaOnly = yield* xAdapter.publish({
            credentials: credentials,
            media: [
              { byteSize: 12, mimeType: "image/png", url: "https://cdn.peal.example/img.png" },
            ],
            targetOptions: { platform: "x" },
            text: "",
          });
          expect(xMediaOnly.externalPostId).toBe("tw_media_only_1");

          const xEmpty = yield* Effect.exit(
            xAdapter.publish({
              credentials: credentials,
              media: [],
              targetOptions: { platform: "x" },
              text: "   ",
            }),
          );
          expect(Exit.isFailure(xEmpty)).toBe(true);

          // BUG-035: classifyDistilledError avoids numeric/substring false positives
          expect(classifyDistilledError("x", "Image width 2400px exceeds limit").kind).toBe(
            "network_error",
          );
          expect(classifyDistilledError("x", "Post 140199 failed transiently").kind).toBe(
            "network_error",
          );
          expect(classifyDistilledError("linkedin", "Missing uploadToken field").kind).toBe(
            "network_error",
          );
          expect(classifyDistilledError("x", "HTTP 401 Unauthorized").kind).toBe("auth_expired");
          expect(classifyDistilledError("x", "HTTP 429 Too Many Requests").kind).toBe(
            "rate_limited",
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "releases 23h dedupe fingerprint on 429 rate_limited so retries actually publish (BUG-036)",
    () =>
      Effect.gen(function* () {
        let attemptCount = 0;
        let shouldRateLimit = true;

        const stubSocialRegistry = Layer.succeed(SocialAdapterRegistry, {
          all: [],
          get: (platform) => ({
            fetchNativePosts: () => Effect.succeed([]),
            platform,
            publish: () => {
              attemptCount += 1;
              if (shouldRateLimit) {
                return Effect.fail(classifyDistilledError(platform, "HTTP 429 Too Many Requests"));
              }

              return Effect.succeed({
                externalPostId: "tw_retry_ok",
                liveVerified: true,
                mode: "direct" as const,
                permalink: "https://x.com/retry/status/tw_retry_ok",
                platform,
                threadIds: ["tw_retry_ok"],
                warnings: [],
              });
            },
            verifyLive: (_creds, externalPostId) =>
              Effect.succeed({
                externalPostId,
                platform,
                publiclyVisible: true,
                verified: true,
              }),
          }),
        });

        const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
        const config = ServerConfigTest({ billingEnabled: false });
        const runtimeHarness = makePealRuntimeInMemory();
        const payments = makePaymentProviderMemory();
        const adExec = makeAdExecutorMemory();

        const baseInfra = Layer.mergeAll(
          config,
          fakeHttp,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          stubSocialRegistry,
          AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
        );
        const authAndVault = Layer.mergeAll(
          PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
          TokenVaultLive.pipe(Layer.provide(baseInfra)),
        );
        const fullInfra = Layer.mergeAll(
          baseInfra,
          authAndVault,
          AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureCascadeLive,
          ReconnectAlertsLive,
          payments.layer,
          PublishDispatcherLive,
          adExec.layer,
        ).pipe(Layer.provide(fullInfra));
        const appLayer = Layer.mergeAll(
          fullInfra,
          externals,
          runtimeHarness.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const peal = yield* PealApi.Client;
          const workspaceId = WorkspaceId.make("ws_retry_1");
          const ownerId = UserId.make("usr_retry_1");
          const postId = PostId.make("post_retry_1");
          const targetId = PostTargetId.make("tgt_retry_1");
          const socialAccountId = SocialAccountId.make("soc_retry_1");

          yield* store.upsertMembership({
            email: "owner@retry.example",
            mfaEnabled: true,
            name: "Retry Owner",
            role: "owner",
            userId: ownerId,
            workspaceId,
          });
          yield* auth.registerSession({ secondFactor: true, token: "tok_p", userId: ownerId });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_w",
            userId: ownerId,
            workspaceId,
          });

          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_p" });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_w" });
          const nowMs = yield* Clock.currentTimeMillis;

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Retry Co",
              ownerId,
              slug: "retry-co",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: personHeaders },
          );
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Retry X",
              externalAccountId: "x_retry_1",
              handle: "@retry",
              loginKind: null,
              platform: "x",
              socialAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/x/retry",
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* vault.storeSocialCredential({
            accountRefId: socialAccountId,
            credentials: {
              accessToken: Redacted.make("x_tok"),
              externalAccountId: "x_retry_1",
              handle: "@retry",
            },
            expiresAtMs: null,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "retry_key_1",
              parts: [{ mediaIds: [], text: "Retry works" }],
              postId,
              targets: [{ platform: "x", socialAccountId, targetId }],
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs + 60_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: ownerHeaders },
          );

          const payloadJson = yield* Schema.encodeEffect(publishPayloadSchema)({
            postId,
            targets: [{ media: [], platform: "x", socialAccountId, targetId, text: "Retry works" }],
            workspaceId,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_retry_429",
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson,
            runAtMs: nowMs - 1000,
            targetRef: postId,
            workspaceId,
          });

          // Attempt 1 hits 429 rate_limited -> schedules retry AND releases dedupe fingerprint!
          const firstRun = yield* runPostDispatchOnce();
          expect(firstRun.retriedJobs).toBe(1);
          expect(firstRun.publishedTargets).toBe(0);

          // Re-schedule immediately to simulate backoff elapsed and lift the rate limit
          shouldRateLimit = false;
          yield* store.failJob({
            workspaceId,
            jobId: "job_retry_429",
            reason: "429 retry ready",
            retryAtMs: nowMs - 500,
          });

          // Attempt 2 MUST NOT treat it as duplicate — it publishes cleanly!
          const secondRun = yield* runPostDispatchOnce();
          expect(secondRun.publishedTargets).toBe(1);
          expect(secondRun.deduplicatedTargets).toBe(0);
          expect(attemptCount).toBe(2);
        }).pipe(Effect.provide(appLayer));
      }),
  );

  it.effect(
    "classifies TikTok 401/429 HTTP & error-code responses accurately in publish and verifyLive (BUG-066)",
    () =>
      Effect.gen(function* () {
        let mode: "auth401" | "rate429" | "verify503" = "auth401";
        const fakeHttpLayer = PublicHttpFake(() => {
          if (mode === "auth401") {
            return {
              body: JSON.stringify({ error: { code: "access_token_invalid", message: "Expired" } }),
              status: 401,
            };
          }
          if (mode === "rate429") {
            return {
              body: JSON.stringify({
                error: { code: "rate_limit_exceeded", message: "Slow down" },
              }),
              status: 200,
            };
          }
          return { body: "Service Unavailable", status: 503 };
        });

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const tt = registry.get("tiktok");
          const credentials = {
            accessToken: Redacted.make("tt_tok"),
            externalAccountId: "tt_1",
            handle: "@peal",
          };
          const request = {
            credentials: credentials,
            media: [
              { byteSize: 1000, mimeType: "video/mp4", url: "https://cdn.example.com/v.mp4" },
            ],
            targetOptions: {
              platform: "tiktok" as const,
              privacyLevel: "PUBLIC_TO_EVERYONE" as const,
            },
            text: "Hello TikTok",
          };

          const authRes = yield* tt.publish(request).pipe(Effect.result);
          expect(authRes._tag).toBe("Failure");
          if (authRes._tag === "Failure") {
            expect(authRes.failure.kind).toBe("auth_expired");
          }

          mode = "rate429";
          const rateRes = yield* tt.publish(request).pipe(Effect.result);
          expect(rateRes._tag).toBe("Failure");
          if (rateRes._tag === "Failure") {
            expect(rateRes.failure.kind).toBe("rate_limited");
          }

          mode = "verify503";
          const verifyRes = yield* tt.verifyLive(credentials, "pub_123").pipe(Effect.result);
          expect(verifyRes._tag).toBe("Failure");
          if (verifyRes._tag === "Failure") {
            expect(verifyRes.failure.kind).toBe("network_error");
          }
        }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttpLayer))));
      }),
  );
});
