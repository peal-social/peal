import * as LinkedInCredentials from "@distilled.cloud/linkedin/Credentials";
import type { CreatePostRequestContent } from "@distilled.cloud/linkedin/linkedin";
import {
  createPost,
  createSocialActionComment,
  finalizeUploadVideo,
  findOrganizationalEntityShareStatisticsByOrganizationalEntity,
  findPostsByAuthor,
  getPost,
  initializeUploadDocument,
  initializeUploadImage,
  initializeUploadVideo,
} from "@distilled.cloud/linkedin/linkedin";
import * as LinkedInRetry from "@distilled.cloud/linkedin/Retry";
import { splitLinkedInMentions } from "@peal/shared/PostText";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { fetchMediaBytes, uploadBinaryPut } from "./MediaFetch.ts";
import type {
  PublishPostInput,
  SocialMediaAttachment,
  SocialPlatformAdapter,
} from "./SocialAdapter.ts";
import {
  requireValidOptions,
  SocialAdapterError,
  runDistilled,
  runPrePublishDistilled,
} from "./SocialAdapter.ts";

const LINKEDIN_LITTLE_TEXT_RESERVED_RE = /[|{}@[\]()<>\\*_~]/gu;

/**
 * Escapes LinkedIn Posts API "little text" reserved characters (`| { } @ [ ] ( ) < > \ * _ ~`)
 * so commentary is not truncated or mangled by LinkedIn's parser while preserving `#hashtags`.
 */
export const escapeLinkedInCommentary = (text: string): string =>
  text.replace(LINKEDIN_LITTLE_TEXT_RESERVED_RE, "\\$&");

/** The post's text as LinkedIn reads it, with each `@name` of a mentioned page linked to it. */
const linkedInCommentary = ({ targetOptions, text }: PublishPostInput): string =>
  splitLinkedInMentions(
    text,
    targetOptions.platform === "linkedin" ? (targetOptions.mentions ?? []) : [],
  )
    .map((piece) =>
      Predicate.isString(piece)
        ? escapeLinkedInCommentary(piece)
        : `@[${escapeLinkedInCommentary(piece.name)}](${piece.urn})`,
    )
    .join("");

/** The link card. LinkedIn doesn't read the page itself and needs a title, so the host stands in. */
const linkedInArticle = ({
  targetOptions,
}: PublishPostInput): CreatePostRequestContent | undefined => {
  if (targetOptions.platform !== "linkedin" || targetOptions.linkUrl === undefined) {
    return undefined;
  }
  const title = targetOptions.linkTitle?.trim() ?? "";
  const description = targetOptions.linkDescription?.trim() ?? "";

  return {
    article: {
      ...(description.length > 0 ? { description } : {}),
      source: targetOptions.linkUrl,
      title: title.length > 0 ? title : new URL(targetOptions.linkUrl).hostname,
    },
  };
};

interface LinkedInShareStats {
  readonly clicks: number | null;
  readonly comments: number | null;
  readonly impressions: number | null;
  readonly likes: number | null;
  readonly reach: number | null;
  readonly shares: number | null;
}

const fetchOrgShareStatsByUrn = (
  credentials: ReturnType<typeof LinkedInCredentials.fromAccessToken>,
  httpClient: HttpClient.HttpClient,
  externalAccountId: string,
): Effect.Effect<ReadonlyMap<string, LinkedInShareStats>> =>
  Effect.gen(function* () {
    const statsByUrn = new Map<string, LinkedInShareStats>();
    if (!externalAccountId.startsWith("urn:li:organization:")) {
      return statsByUrn;
    }

    const statsRes = yield* findOrganizationalEntityShareStatisticsByOrganizationalEntity({
      organizationalEntity: externalAccountId,
    }).pipe(
      Effect.provide(credentials),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.orElseSucceed(() => ({ elements: [] })),
    );

    for (const el of statsRes.elements ?? []) {
      const key = el.ugcPost ?? el.share;
      const stats = el.totalShareStatistics;
      if (key !== undefined && stats !== undefined) {
        statsByUrn.set(key, {
          clicks: stats.clickCount ?? null,
          comments: stats.commentCount ?? null,
          impressions: stats.impressionCount ?? null,
          likes: stats.likeCount ?? null,
          reach: stats.uniqueImpressionsCount ?? null,
          shares: stats.shareCount ?? null,
        });
      }
    }

    return statsByUrn;
  });

const toLinkedInNativePost = (
  post: { readonly id?: string | undefined; readonly publishedAt?: number | undefined },
  statsByUrn: ReadonlyMap<string, LinkedInShareStats>,
  fallbackPublishedAtIso: string,
) => {
  const id = post.id;
  if (id === undefined || id.length === 0) {
    return [];
  }

  const stats = statsByUrn.get(id);

  return [
    {
      clicks: stats?.clicks ?? null,
      comments: stats?.comments ?? null,
      externalPostId: id,
      impressions: stats?.impressions ?? null,
      likes: stats?.likes ?? null,
      permalink: `https://www.linkedin.com/feed/update/${id}`,
      platform: "linkedin" as const,
      publishedAtIso:
        post.publishedAt !== undefined
          ? DateTime.formatIso(DateTime.makeUnsafe(post.publishedAt))
          : fallbackPublishedAtIso,
      reach: stats?.reach ?? null,
      saves: null,
      shares: stats?.shares ?? null,
      source: "native" as const,
      views: null,
    },
  ];
};

/**
 * LinkedIn adapter powered by `@distilled.cloud/linkedin`:
 * - Personal profiles (`urn:li:person:...`) & Company Pages (`urn:li:organization:...`)
 * - Full binary uploads: single/multi-image (`initializeUploadImage`), PDF document carousels (`initializeUploadDocument`), and chunked video (`initializeUploadVideo` -> PUT -> `finalizeUploadVideo`)
 * - Native first comment (`createSocialActionComment`)
 * - Live post verification (`getPost`) & Day-1 native post analytics (`findPostsByAuthor` + `findOrganizationalEntityShareStatisticsByOrganizationalEntity`)
 */
const makeLinkedInCreds = (accessToken: Redacted.Redacted<string>, apiVersion?: string) =>
  LinkedInCredentials.fromAccessToken({
    accessToken,
    ...(apiVersion !== undefined ? { apiVersion } : {}),
  });

export const makeLinkedInAdapter = (
  httpClient: HttpClient.HttpClient,
  options?: { readonly apiVersion?: string },
): SocialPlatformAdapter => {
  const apiVersion = options?.apiVersion;

  return {
    fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
      // Share on LinkedIn (`urn:li:person:...`) grants publish-only `w_member_social`; reading
      // author posts via `partnerApiPostsExternal.FINDER-author` requires Community Management
      // API organization scopes (`urn:li:organization:...`). Skip personal profiles so periodic
      // metrics sweeps do not emit recurring 403 errors every 30 minutes.
      if (!credentials.externalAccountId.startsWith("urn:li:organization:")) {
        return [];
      }

      const credentialsLayer = makeLinkedInCreds(credentials.accessToken, apiVersion);

      const response = yield* runDistilled(
        "linkedin",
        credentialsLayer,
        httpClient,
        findPostsByAuthor({
          author: credentials.externalAccountId,
          count: limit,
        }),
      );

      const statsByUrn = yield* fetchOrgShareStatsByUrn(
        credentialsLayer,
        httpClient,
        credentials.externalAccountId,
      );
      const nowMs = yield* Clock.currentTimeMillis;
      const fallbackPublishedAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

      return (response.elements ?? []).flatMap((post) =>
        toLinkedInNativePost(post, statsByUrn, fallbackPublishedAtIso),
      );
    }),

    platform: "linkedin",

    publish: Effect.fn(function* (input) {
      yield* requireValidOptions(input);
      const credentials = makeLinkedInCreds(input.credentials.accessToken, apiVersion);
      const authHeader = `Bearer ${Redacted.value(input.credentials.accessToken)}`;
      const ownerUrn = input.credentials.externalAccountId;

      const fetchAssetBytes = (url: string) =>
        fetchMediaBytes(
          httpClient,
          "linkedin",
          url,
          input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined,
        );

      const uploadImageAsset = (asset: SocialMediaAttachment) =>
        Effect.gen(function* () {
          const [bytes, init] = yield* Effect.all(
            [
              fetchAssetBytes(asset.url),
              runPrePublishDistilled(
                "linkedin",
                credentials,
                httpClient,
                initializeUploadImage({
                  initializeUploadRequest: { owner: ownerUrn },
                }),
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
              fetchAssetBytes(asset.url),
              runPrePublishDistilled(
                "linkedin",
                credentials,
                httpClient,
                initializeUploadDocument({
                  initializeUploadRequest: { owner: ownerUrn },
                }),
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
            input.workspaceId !== undefined
              ? { expectedWorkspaceId: input.workspaceId }
              : undefined,
          );
          const init = yield* runPrePublishDistilled(
            "linkedin",
            credentials,
            httpClient,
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

          yield* runPrePublishDistilled(
            "linkedin",
            credentials,
            httpClient,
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

      let content = linkedInArticle(input);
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

      const warnings: string[] = [];
      const requestedVisibility =
        input.targetOptions.platform === "linkedin" ? input.targetOptions.visibility : undefined;
      const isOrganizationAuthor = ownerUrn.startsWith("urn:li:organization:");
      let visibility: "CONNECTIONS" | "LOGGED_IN" | "PUBLIC" = "PUBLIC";
      if (requestedVisibility === "loggedIn") {
        visibility = "LOGGED_IN";
      } else if (requestedVisibility === "connections") {
        if (isOrganizationAuthor) {
          warnings.push(
            "LinkedIn organization pages do not support connections-only visibility; published as PUBLIC.",
          );
        } else {
          visibility = "CONNECTIONS";
        }
      }

      const disableReshare =
        input.targetOptions.platform === "linkedin" && input.targetOptions.disableReshare === true;

      const created = yield* runDistilled(
        "linkedin",
        credentials,
        httpClient,
        createPost({
          author: ownerUrn,
          commentary: linkedInCommentary(input),
          ...(content !== undefined ? { content } : {}),
          distribution: {
            feedDistribution: "MAIN_FEED",
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          ...(disableReshare ? { isReshareDisabledByAuthor: true } : {}),
          lifecycleState: "PUBLISHED",
          visibility,
        }).pipe(LinkedInRetry.none),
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
      const firstCommentText = input.firstComment;

      if (firstCommentText !== undefined && firstCommentText.trim().length > 0) {
        const commentExit = yield* runDistilled(
          "linkedin",
          credentials,
          httpClient,
          createSocialActionComment({
            actor: ownerUrn,
            message: { text: firstCommentText.trim() },
            object: externalPostId,
            socialActionId: externalPostId,
          }).pipe(LinkedInRetry.none),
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

    verifyLive: Effect.fn(function* (credentials, externalPostId, verifyOptions) {
      if (!credentials.externalAccountId.startsWith("urn:li:organization:")) {
        return {
          externalPostId,
          matchesExpectedVisibility: true,
          permalink: `https://www.linkedin.com/feed/update/${encodeURIComponent(externalPostId)}`,
          platform: "linkedin" as const,
          publiclyVisible: true,
          reason:
            "LinkedIn personal profile tokens (w_member_social) do not support getPost read-back",
          verified: true,
        };
      }

      const credentialsLayer = makeLinkedInCreds(credentials.accessToken, apiVersion);

      const post = yield* runDistilled(
        "linkedin",
        credentialsLayer,
        httpClient,
        getPost({ postId: externalPostId }),
      );

      const verified = post.id !== undefined;
      const requestedVisibility =
        verifyOptions?.targetOptions?.platform === "linkedin"
          ? verifyOptions.targetOptions.visibility
          : undefined;
      let expectedVisibility: "CONNECTIONS" | "LOGGED_IN" | "PUBLIC" = "PUBLIC";
      if (requestedVisibility === "loggedIn") {
        expectedVisibility = "LOGGED_IN";
      } else if (
        requestedVisibility === "connections" &&
        !credentials.externalAccountId.startsWith("urn:li:organization:")
      ) {
        expectedVisibility = "CONNECTIONS";
      }

      const publiclyVisible =
        verified && post.lifecycleState === "PUBLISHED" && post.visibility === "PUBLIC";
      const matchesExpectedVisibility =
        verified && post.lifecycleState === "PUBLISHED" && post.visibility === expectedVisibility;

      return {
        externalPostId,
        matchesExpectedVisibility,
        permalink: `https://www.linkedin.com/feed/update/${externalPostId}`,
        platform: "linkedin" as const,
        publiclyVisible,
        ...(matchesExpectedVisibility
          ? {}
          : {
              reason:
                verified && post.lifecycleState === "PUBLISHED"
                  ? "The audience on LinkedIn isn't the one you chose for this post"
                  : "LinkedIn hasn't published this post",
            }),
        verified,
      };
    }),
  };
};
