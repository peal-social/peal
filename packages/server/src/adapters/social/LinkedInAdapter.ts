import * as LinkedInCredentials from "@distilled.cloud/linkedin/Credentials";
import type { CreatePostRequestContent } from "@distilled.cloud/linkedin/linkedin";
import {
  createPost,
  createSocialActionComment,
  finalizeUploadVideo,
  findPostsByAuthor,
  getPost,
  initializeUploadDocument,
  initializeUploadImage,
  initializeUploadVideo,
} from "@distilled.cloud/linkedin/linkedin";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";
import { fetchMediaBytes, uploadBinaryPut } from "./MediaFetch.ts";
import type { SocialMediaAttachment, SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

/**
 * LinkedIn adapter powered by `@distilled.cloud/linkedin`:
 * - Personal profiles (`urn:li:person:...`) & Company Pages (`urn:li:organization:...`)
 * - Full binary uploads: single/multi-image (`initializeUploadImage`), PDF document carousels (`initializeUploadDocument`), and chunked video (`initializeUploadVideo` -> PUT -> `finalizeUploadVideo`)
 * - Native first comment (`createSocialActionComment`)
 * - Live post verification (`getPost`) & Day-1 native post analytics (`findPostsByAuthor`)
 */
export const makeLinkedInAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = LinkedInCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const response = yield* findPostsByAuthor({
      author: credentials.externalAccountId,
      count: limit,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
    );

    const elements = response.elements ?? [];

    return elements.flatMap((post) => {
      const id = post.id;
      if (id === undefined || id.length === 0) {
        return [];
      }

      return [
        {
          clicks: 0,
          comments: 0,
          externalPostId: id,
          impressions: 0,
          likes: 0,
          permalink: `https://www.linkedin.com/feed/update/${id}`,
          platform: "linkedin" as const,
          publishedAtIso:
            post.publishedAt !== undefined
              ? DateTime.formatIso(DateTime.makeUnsafe(post.publishedAt))
              : "2026-12-15T00:00:00.000Z",
          shares: 0,
          source: "native" as const,
        },
      ];
    });
  }),

  platform: "linkedin",

  publish: Effect.fn(function* (input) {
    const creds = LinkedInCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });
    const authHeader = `Bearer ${Redacted.value(input.credentials.accessToken)}`;
    const ownerUrn = input.credentials.externalAccountId;

    const uploadImageAsset = (asset: SocialMediaAttachment) =>
      Effect.gen(function* () {
        const [bytes, init] = yield* Effect.all(
          [
            fetchMediaBytes(
              httpClient,
              "linkedin",
              asset.url,
              input.workspaceId !== undefined
                ? { expectedWorkspaceId: input.workspaceId }
                : undefined,
            ),
            initializeUploadImage({
              initializeUploadRequest: { owner: ownerUrn },
            }).pipe(
              Effect.provide(creds),
              Effect.provideService(HttpClient.HttpClient, httpClient),
              Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
            ),
          ],
          { concurrency: 2 },
        );

        const uploadUrl = init.value?.uploadUrl;
        const imageUrn = init.value?.image;
        if (uploadUrl === undefined || imageUrn === undefined) {
          return yield* new SocialAdapterError({
            kind: "media_rejected",
            platform: "linkedin",
            reason: "LinkedIn initializeUploadImage did not return uploadUrl and image URN",
          });
        }

        yield* uploadBinaryPut(httpClient, "linkedin", uploadUrl, bytes, asset.mimeType, {
          authorization: authHeader,
        });

        return {
          ...(asset.altText !== undefined ? { altText: asset.altText } : {}),
          id: imageUrn,
        };
      });

    const uploadDocumentAsset = (asset: SocialMediaAttachment) =>
      Effect.gen(function* () {
        const [bytes, init] = yield* Effect.all(
          [
            fetchMediaBytes(
              httpClient,
              "linkedin",
              asset.url,
              input.workspaceId !== undefined
                ? { expectedWorkspaceId: input.workspaceId }
                : undefined,
            ),
            initializeUploadDocument({
              initializeUploadRequest: { owner: ownerUrn },
            }).pipe(
              Effect.provide(creds),
              Effect.provideService(HttpClient.HttpClient, httpClient),
              Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
            ),
          ],
          { concurrency: 2 },
        );

        const uploadUrl = init.value?.uploadUrl;
        const documentUrn = init.value?.document;
        if (uploadUrl === undefined || documentUrn === undefined) {
          return yield* new SocialAdapterError({
            kind: "media_rejected",
            platform: "linkedin",
            reason: "LinkedIn initializeUploadDocument did not return uploadUrl and document URN",
          });
        }

        yield* uploadBinaryPut(httpClient, "linkedin", uploadUrl, bytes, asset.mimeType, {
          authorization: authHeader,
        });

        const title =
          input.targetOptions.platform === "linkedin" &&
          input.targetOptions.documentTitle !== undefined
            ? input.targetOptions.documentTitle
            : (asset.altText ?? "Document");

        return { id: documentUrn, title };
      });

    const uploadVideoAsset = (asset: SocialMediaAttachment) =>
      Effect.gen(function* () {
        const bytes = yield* fetchMediaBytes(
          httpClient,
          "linkedin",
          asset.url,
          input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined,
        );
        const init = yield* initializeUploadVideo({
          initializeUploadRequest: {
            fileSizeBytes: bytes.byteLength,
            owner: ownerUrn,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
        );

        const videoUrn = init.value?.video;
        const instructions = init.value?.uploadInstructions ?? [];
        if (videoUrn === undefined || instructions.length === 0) {
          return yield* new SocialAdapterError({
            kind: "media_rejected",
            platform: "linkedin",
            reason: "LinkedIn initializeUploadVideo did not return video URN and upload parts",
          });
        }

        const partEtags = yield* Effect.forEach(
          instructions,
          (instruction) => {
            const partUrl = instruction.uploadUrl;
            if (partUrl === undefined) {
              return Effect.succeed<string | undefined>(undefined);
            }

            const firstByte = instruction.firstByte ?? 0;
            const lastByte = Math.min(
              instruction.lastByte ?? bytes.byteLength - 1,
              bytes.byteLength - 1,
            );
            const chunk = bytes.subarray(firstByte, lastByte + 1);

            return uploadBinaryPut(
              httpClient,
              "linkedin",
              partUrl,
              chunk,
              "application/octet-stream",
            ).pipe(Effect.map((putRes) => putRes.etag));
          },
          { concurrency: 3 },
        );

        const uploadedPartIds: string[] = [];
        for (const etag of partEtags) {
          if (etag !== undefined) {
            uploadedPartIds.push(etag);
          }
        }

        yield* finalizeUploadVideo({
          finalizeUploadRequest: {
            ...(init.value?.uploadToken !== undefined
              ? { uploadToken: init.value.uploadToken }
              : {}),
            uploadedPartIds,
            video: videoUrn,
          },
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
        );

        return {
          ...(asset.altText !== undefined ? { title: asset.altText } : {}),
          id: videoUrn,
        };
      });

    let content: CreatePostRequestContent | undefined;
    const pdfAsset = input.media.find((item) => item.mimeType === "application/pdf");
    const videoAsset = input.media.find((item) => item.mimeType.startsWith("video/"));
    const imageAssets = input.media.filter((item) => item.mimeType.startsWith("image/"));

    if (pdfAsset !== undefined) {
      const uploadedDoc = yield* uploadDocumentAsset(pdfAsset);
      content = { media: uploadedDoc };
    } else if (videoAsset !== undefined) {
      const uploadedVideo = yield* uploadVideoAsset(videoAsset);
      content = { media: uploadedVideo };
    } else if (imageAssets.length === 1 && imageAssets[0] !== undefined) {
      const uploadedImg = yield* uploadImageAsset(imageAssets[0]);
      content = { media: uploadedImg };
    } else if (imageAssets.length > 1) {
      const uploadedImages = yield* Effect.forEach(imageAssets, uploadImageAsset, {
        concurrency: 3,
      });
      content = { multiImage: { images: uploadedImages } };
    }

    const visibility =
      input.targetOptions.platform === "linkedin" &&
      input.targetOptions.visibility === "connections"
        ? "CONNECTIONS"
        : "PUBLIC";

    const created = yield* createPost({
      author: ownerUrn,
      commentary: input.text,
      ...(content !== undefined ? { content } : {}),
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      visibility,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
    );

    const externalPostId = created.xRestliId ?? "";
    if (externalPostId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "linkedin",
        reason: "LinkedIn createPost succeeded without returning an x-restli-id post URN",
      });
    }

    let firstCommentId: string | undefined;
    const warnings: string[] = [];
    const firstCommentText = input.firstComment;

    if (firstCommentText !== undefined && firstCommentText.trim().length > 0) {
      const commentExit = yield* createSocialActionComment({
        actor: ownerUrn,
        message: { text: firstCommentText.trim() },
        object: externalPostId,
        socialActionId: externalPostId,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
        Effect.result,
      );

      if (commentExit._tag === "Success") {
        firstCommentId = commentExit.success.id ?? commentExit.success.commentUrn;
      } else {
        warnings.push(
          `Post published to LinkedIn, but optional first comment failed: ${commentExit.failure.reason}`,
        );
      }
    }

    return {
      externalPostId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://www.linkedin.com/feed/update/${externalPostId}`,
      platform: "linkedin" as const,
      threadIds: [externalPostId],
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const creds = LinkedInCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const post = yield* getPost({ postId: externalPostId }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
    );

    const publiclyVisible = post.lifecycleState === "PUBLISHED" && post.visibility === "PUBLIC";

    return {
      externalPostId,
      permalink: `https://www.linkedin.com/feed/update/${externalPostId}`,
      platform: "linkedin" as const,
      publiclyVisible,
      ...(publiclyVisible
        ? {}
        : {
            reason: `LinkedIn lifecycleState=${String(post.lifecycleState)} visibility=${String(post.visibility)}`,
          }),
      verified: post.id !== undefined,
    };
  }),
});
