import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  PealApi,
  PostRevision,
  SchedulePost,
} from "@peal/domain";
import { MediaAssetId, PostId, PostTargetId, SocialAccountId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { fetchMediaBytes } from "../src/adapters/social/MediaFetch.ts";
import type { PublishPostInput } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError } from "../src/adapters/social/SocialAdapter.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type { MediaAssetRecord } from "../src/db/OperationalStore.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { Mailer } from "../src/mail/Mailer.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import {
  CDN_ORIGIN,
  makeMediaServer,
  S3_BUCKET,
  S3_ORIGIN,
  seedWorkspaceWithKey,
  withoutS3,
  withS3,
} from "./media-harness.ts";

/** Publishes one post with one stored asset; answers what the adapter got and what members read. */
const publishWith = (input: {
  readonly asset: Partial<MediaAssetRecord>;
  readonly config: Parameters<typeof makeMediaServer>[0]["config"];
  /** Publishes a video to YouTube with this file as its thumbnail. */
  readonly cover?: "missing" | "stored";
  readonly onPublish?: (post: PublishPostInput) => Effect.Effect<void, SocialAdapterError>;
  /** Publishes the file to TikTok's inbox instead of LinkedIn. */
  readonly tiktok?: boolean;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const server = yield* makeMediaServer({
      checkPostMedia: false,
      config: input.config,
      ...(input.onPublish !== undefined ? { onPublish: input.onPublish } : {}),
    });

    return yield* Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      const vault = yield* TokenVault;
      const { ownerHeaders, wsId } = yield* seedWorkspaceWithKey({
        scopes: ["workspace:read"],
        workspaceId: input.workspaceId,
      });
      const socialAccountId = SocialAccountId.make(`sa_${input.workspaceId}`);
      const otherPlatform = input.tiktok === true ? "tiktok" : "linkedin";
      const platform = input.cover !== undefined ? "youtube" : otherPlatform;
      const coverId = MediaAssetId.make("med_cover");
      yield* peal.ConnectSocialAccount(
        new ConnectSocialAccount({
          displayName: "LinkedIn page",
          externalAccountId: "ext_li",
          handle: "@page",
          loginKind: null,
          platform,
          socialAccountId,
          tokenExpiresAt: null,
          vaultRef: `vault:${socialAccountId}`,
          workspaceId: wsId,
        }),
        { headers: ownerHeaders },
      );
      yield* vault.storeSocialCredential({
        accountRefId: socialAccountId,
        credentials: {
          accessToken: Redacted.make("tok_li_synthetic"),
          externalAccountId: "ext_li",
          handle: "@page",
        },
        expiresAtMs: null,
        platform,
        refreshToken: null,
        scopes: "w_member_social",
        workspaceId: wsId,
        xAnalyticsOptIn: false,
      });
      const mediaId = MediaAssetId.make("med_source");
      yield* store.saveMediaAsset({
        byteSize: 12,
        contentType: "image/png",
        createdAtIso: "2026-12-20T00:00:00.000Z",
        fileName: "hero.png",
        mediaAssetId: mediaId,
        objectKey: `workspaces/${wsId}/media/med_source/hero.png`,
        publicUrl: `${CDN_ORIGIN}/workspaces/${wsId}/media/med_source/hero.png`,
        workspaceId: wsId,
        ...input.asset,
      });
      if (input.cover === "stored") {
        yield* store.saveMediaAsset({
          byteSize: 7,
          contentType: "image/jpeg",
          createdAtIso: "2026-12-20T00:00:00.000Z",
          fileName: "cover.jpg",
          mediaAssetId: coverId,
          objectKey: `workspaces/${wsId}/media/med_cover/cover.jpg`,
          publicUrl: "https://attacker.example/cover.jpg",
          workspaceId: wsId,
        });
      }
      const postId = PostId.make(`post_${input.workspaceId}`);
      yield* peal.CreatePost(
        new CreatePost({
          idempotencyKey: `idem_${input.workspaceId}`,
          parts: [{ mediaIds: [mediaId], text: "With media" }],
          postId,
          targets: [
            {
              ...(input.cover !== undefined
                ? { options: { platform: "youtube" as const, thumbnailMediaId: coverId } }
                : {}),
              ...(input.tiktok === true
                ? { options: { deliveryMode: "draftInbox" as const, platform: "tiktok" as const } }
                : {}),
              platform,
              socialAccountId,
              targetId: PostTargetId.make(`tgt_${input.workspaceId}`),
            },
          ],
          workspaceId: wsId,
        }),
        { headers: ownerHeaders },
      );
      const nowMs = yield* Clock.currentTimeMillis;
      yield* peal.SchedulePost(
        new SchedulePost({
          postId,
          // YouTube needs a person to agree to the version they read.
          revision: PostRevision.make(0),
          scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
          timeZone: TimeZone.make("UTC"),
          workspaceId: wsId,
        }),
        { headers: ownerHeaders },
      );
      yield* server.runtime.control.drain;
      yield* runPostDispatchOnce(10);
      yield* server.runtime.control.drain;
      const view = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
      const emails = yield* (yield* Mailer).getSentEmails;
      const job = yield* store.getJob(publishJobId(wsId, postId).id);

      return {
        covers: server.published.map((post) => post.coverMedia),
        reasons: [
          ...emails.flatMap(({ email }) =>
            email.kind === "postPublishFailed"
              ? email.failures.map((failure) => failure.failureReason)
              : [],
          ),
          job?.lastError ?? "",
        ],
        status: view?.posts[postId]?.status,
        urls: server.published.flatMap((post) => post.media.map((item) => item.url)),
      };
    }).pipe(Effect.provide(server.services));
  });

describe("publishing reads media from the workspace's own storage", () => {
  it.live("uses the stored object, not the address kept on the row", () =>
    Effect.gen(function* () {
      const { urls } = yield* publishWith({
        asset: { publicUrl: "https://attacker.example/swapped.png" },
        config: withS3,
        workspaceId: "ws_source_owned",
      });
      expect(urls).toEqual([`${CDN_ORIGIN}/workspaces/ws_source_owned/media/med_source/hero.png`]);
    }).pipe(Effect.scoped),
  );

  it.live("signs the stored object when the bucket is private", () =>
    Effect.gen(function* () {
      const { urls } = yield* publishWith({
        asset: { publicUrl: "https://attacker.example/swapped.png" },
        config: { ...withS3, s3PublicBaseUrl: Option.none() },
        workspaceId: "ws_source_private",
      });
      expect(urls[0]).toContain(
        `${S3_ORIGIN}/${S3_BUCKET}/workspaces/ws_source_private/media/med_source/hero.png?`,
      );
    }).pipe(Effect.scoped),
  );

  it.live("gives TikTok a link on Peal's own domain for a photo in a private bucket", () =>
    Effect.gen(function* () {
      const privateBucket = { ...withS3, s3PublicBaseUrl: Option.none() };
      const photo = yield* publishWith({
        asset: { contentType: "image/jpeg" },
        config: privateBucket,
        tiktok: true,
        workspaceId: "ws_tiktok_photo",
      });
      expect(photo.urls).toHaveLength(1);
      expect(photo.urls[0]).toMatch(
        /^https:\/\/api\.peal\.example\/api\/media\/signed\/ws_tiktok_photo\/med_source\/\d+\/[0-9a-f]{64}$/u,
      );

      // Peal uploads a video itself, and a public address needs no link.
      const video = yield* publishWith({
        asset: { contentType: "video/mp4" },
        config: privateBucket,
        tiktok: true,
        workspaceId: "ws_tiktok_video",
      });
      expect(video.urls[0]).toContain(`${S3_ORIGIN}/${S3_BUCKET}/`);
      const publicPhoto = yield* publishWith({
        asset: { contentType: "image/jpeg" },
        config: withS3,
        tiktok: true,
        workspaceId: "ws_tiktok_public",
      });
      expect(publicPhoto.urls[0]).toContain(`${CDN_ORIGIN}/`);
    }).pipe(Effect.scoped),
  );

  it.live("gives the adapter the cover image apart from the post's files", () =>
    Effect.gen(function* () {
      const { covers, urls } = yield* publishWith({
        asset: {},
        config: withS3,
        cover: "stored",
        workspaceId: "ws_cover",
      });
      expect(covers).toEqual([
        {
          byteSize: 7,
          mimeType: "image/jpeg",
          url: `${CDN_ORIGIN}/workspaces/ws_cover/media/med_cover/cover.jpg`,
        },
      ]);
      expect(urls).toEqual([`${CDN_ORIGIN}/workspaces/ws_cover/media/med_source/hero.png`]);
    }).pipe(Effect.scoped),
  );

  it.live("doesn't publish without a cover image that is gone", () =>
    Effect.gen(function* () {
      const { covers, reasons } = yield* publishWith({
        asset: {},
        config: withS3,
        cover: "missing",
        workspaceId: "ws_cover_gone",
      });
      expect(covers).toEqual([]);
      expect(reasons.join(" ")).toContain("med_cover");
    }).pipe(Effect.scoped),
  );

  for (const [label, asset, config] of [
    [
      "was only linked, never copied",
      { byteSize: 0, publicUrl: "https://attacker.example/swapped.png" },
      withS3,
    ],
    [
      "has an external address and no storage is set up",
      { publicUrl: "https://attacker.example/swapped.png" },
      withoutS3,
    ],
    [
      "imitates a local address on another host",
      { publicUrl: "https://attacker.example/api/media/local/ws_source_refused/med_source" },
      withoutS3,
    ],
    [
      "has a key outside the workspace",
      { objectKey: "workspaces/ws_other/media/med_source/hero.png" },
      withS3,
    ],
  ] as const) {
    it.live(`refuses a file that ${label}`, () =>
      Effect.gen(function* () {
        const { reasons, status, urls } = yield* publishWith({
          asset,
          config,
          workspaceId: "ws_source_refused",
        });
        expect(urls).toEqual([]);
        expect(status).toBe("failed");
        expect(reasons).toHaveLength(2);
        for (const reason of reasons) {
          expect(reason).toContain("Add the file to the post again");
        }
      }).pipe(Effect.scoped),
    );
  }
});

describe("post failure reasons", () => {
  it.live("never carry a presigned signature, in the alert email or the job", () =>
    Effect.gen(function* () {
      const signedUrl =
        "https://s3.peal.example/b/hero.png?X-Amz-Credential=AKIA_TEST&X-Amz-Signature=deadbeef";
      const { reasons } = yield* publishWith({
        asset: {},
        config: withS3,
        onPublish: () =>
          Effect.fail(
            new SocialAdapterError({
              kind: "media_rejected",
              platform: "linkedin",
              reason: `HTTP 403 for ${signedUrl} (${encodeURIComponent(signedUrl)})`,
            }),
          ),
        workspaceId: "ws_reason_clean",
      });

      expect(reasons).toHaveLength(2);
      for (const reason of reasons) {
        expect(reason).toContain("https://s3.peal.example/b/hero.png");
        expect(reason).not.toContain("AKIA_TEST");
        expect(reason).not.toContain("deadbeef");
      }
    }).pipe(Effect.scoped),
  );

  it.live("media download errors leave the address out", () =>
    Effect.gen(function* () {
      const url = "https://s3.peal.example/b/hero.png?X-Amz-Signature=deadbeef";
      for (const reply of [{ status: 403 }, { body: "", status: 200 }]) {
        const outcome = yield* Effect.gen(function* () {
          const { client } = yield* PublicHttp;
          return yield* fetchMediaBytes(client, "x", url).pipe(Effect.result);
        }).pipe(Effect.provide(PublicHttpFake(() => reply)));
        expect(Result.isFailure(outcome)).toBe(true);
        if (Result.isFailure(outcome)) {
          expect(outcome.failure.reason).not.toContain("deadbeef");
        }
      }
      // A transport failure names the request in its own message.
      const failed = yield* Effect.gen(function* () {
        const { client } = yield* PublicHttp;
        return yield* fetchMediaBytes(client, "x", url, { maxBytes: 1 }).pipe(Effect.result);
      }).pipe(
        Effect.provide(
          PublicHttpFake(() => ({ headers: { "content-length": "99999999" }, status: 200 })),
        ),
      );
      expect(Result.isFailure(failed)).toBe(true);
      if (Result.isFailure(failed)) {
        expect(failed.failure.reason).not.toContain("deadbeef");
      }
    }).pipe(Effect.scoped),
  );
});
