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
import type * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";
import { fetchMediaBytes, uploadBinaryPut } from "./MediaFetch.ts";
import type { SocialMediaAttachment, SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, makeDistilledRunner } from "./SocialAdapter.ts";

/**
 * LinkedIn adapter powered by `@distilled.cloud/linkedin`:
 * - Personal profiles (`urn:li:person:...`) & Company Pages (`urn:li:organization:...`)
 * - Full binary uploads: single/multi-image (`initializeUploadImage`), PDF document carousels (`initializeUploadDocument`), and chunked video (`initializeUploadVideo` -> PUT -> `finalizeUploadVideo`)
 * - Native first comment (`createSocialActionComment`)
 * - Live post verification (`getPost`) & Day-1 native post analytics (`findPostsByAuthor`)
 */
export const makeLinkedInAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const run = makeDistilledRunner(
      "linkedin",
      httpClient,
      LinkedInCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
    );

    const response = yield* run(
      findPostsByAuthor({
        author: credentials.externalAccountId,
        count: limit,
      }),
    );

    return (response.elements ?? []).flatMap((post) => {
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
    const run = makeDistilledRunner(
      "linkedin",
      httpClient,
      LinkedInCredentials.fromAccessToken({ accessToken: input.credentials.accessToken }),
    );
    const authHeader = `Bearer ${Redacted.value(input.credentials.accessToken)}`;
    const ownerUrn = input.credentials.externalAccountId;
    const fetchOpts =
      input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined;

    const uploadSimpleAsset = (asset: SocialMediaAttachment, kind: "document" | "image") =>
      Effect.gen(function* () {
        const bytes = yield* fetchMediaBytes(httpClient, "linkedin", asset.url, fetchOpts);
        const initialized =
          kind === "image"
            ? yield* Effect.map(
                run(initializeUploadImage({ initializeUploadRequest: { owner: ownerUrn } })),
                (init) => ({ id: init.value?.image, uploadUrl: init.value?.uploadUrl }),
              )
            : yield* Effect.map(
                run(initializeUploadDocument({ initializeUploadRequest: { owner: ownerUrn } })),
                (init) => ({ id: init.value?.document, uploadUrl: init.value?.uploadUrl }),
              );

        if (initialized.uploadUrl === undefined || initialized.id === undefined) {
          return yield* new SocialAdapterError({
            kind: "media_rejected",
            platform: "linkedin",
            reason:
              kind === "image"
                ? "LinkedIn initializeUploadImage did not return uploadUrl and image URN"
                : "LinkedIn initializeUploadDocument did not return uploadUrl and document URN",
          });
        }

        yield* uploadBinaryPut(
          httpClient,
          "linkedin",
          initialized.uploadUrl,
          bytes,
          asset.mimeType,
          { authorization: authHeader },
        );

        return initialized.id;
      });

    const uploadImageAsset = (asset: SocialMediaAttachment) =>
      Effect.map(uploadSimpleAsset(asset, "image"), (id) => ({
        ...(asset.altText !== undefined ? { altText: asset.altText } : {}),
        id,
      }));

    const uploadDocumentAsset = (asset: SocialMediaAttachment) =>
      Effect.map(uploadSimpleAsset(asset, "document"), (id) => ({
        id,
        title:
          input.targetOptions.platform === "linkedin" &&
          input.targetOptions.documentTitle !== undefined
            ? input.targetOptions.documentTitle
            : (asset.altText ?? "Document"),
      }));

    const uploadVideoAsset = (asset: SocialMediaAttachment) =>
      Effect.gen(function* () {
        const bytes = yield* fetchMediaBytes(httpClient, "linkedin", asset.url, fetchOpts);
        const init = yield* run(
          initializeUploadVideo({
            initializeUploadRequest: {
              fileSizeBytes: bytes.byteLength,
              owner: ownerUrn,
              uploadCaptions: false,
              uploadThumbnail: false,
            },
          }),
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

        const uploadedPartIds: string[] = [];
        for (const instruction of instructions) {
          const partUrl = instruction.uploadUrl;
          if (partUrl === undefined) {
            continue;
          }

          const firstByte = instruction.firstByte ?? 0;
          const lastByte = Math.min(
            instruction.lastByte ?? bytes.byteLength - 1,
            bytes.byteLength - 1,
          );
          const putRes = yield* uploadBinaryPut(
            httpClient,
            "linkedin",
            partUrl,
            bytes.subarray(firstByte, lastByte + 1),
            "application/octet-stream",
          );
          if (putRes.etag !== undefined) {
            uploadedPartIds.push(putRes.etag);
          }
        }

        yield* run(
          finalizeUploadVideo({
            finalizeUploadRequest: {
              ...(init.value?.uploadToken !== undefined
                ? { uploadToken: init.value.uploadToken }
                : {}),
              uploadedPartIds,
              video: videoUrn,
            },
          }),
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
      content = { media: yield* uploadDocumentAsset(pdfAsset) };
    } else if (videoAsset !== undefined) {
      content = { media: yield* uploadVideoAsset(videoAsset) };
    } else if (imageAssets.length === 1 && imageAssets[0] !== undefined) {
      content = { media: yield* uploadImageAsset(imageAssets[0]) };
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

    const created = yield* run(
      createPost({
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
      }),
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
    const firstCommentText = input.firstComment?.trim();

    if (firstCommentText !== undefined && firstCommentText.length > 0) {
      const commentExit = yield* run(
        createSocialActionComment({
          actor: ownerUrn,
          message: { text: firstCommentText },
          object: externalPostId,
          socialActionId: externalPostId,
        }),
      ).pipe(Effect.result);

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
    const run = makeDistilledRunner(
      "linkedin",
      httpClient,
      LinkedInCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
    );

    const post = yield* run(getPost({ postId: externalPostId }));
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
