import * as LinkedInCredentials from "@distilled.cloud/linkedin/Credentials";
import type {
  CreatePostRequestContent,
  FindOrganizationalEntityShareStatisticsByOrganizationalEntityResponseElementsItemTotalShareStatistics,
} from "@distilled.cloud/linkedin/linkedin";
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
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import type * as HttpClient from "effect/http/HttpClient";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { fetchMediaBytes, uploadBinaryPut } from "./MediaFetch.ts";
import type {
  NativePostMetricRow,
  OrganicMetricField,
  PublishPostInput,
  SocialMediaAttachment,
  SocialPlatformAdapter,
} from "./SocialAdapter.ts";
import {
  requireValidOptions,
  SocialAdapterError,
  readInsightRows,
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

const shareUrnPattern = /^urn:li:share:\d+$/u;
const ugcPostUrnPattern = /^urn:li:ugcPost:\d+$/u;
const maxUrnsPerStatsRequest = 20;

const linkedInStatsFields = [
  "clicks",
  "comments",
  "impressions",
  "likes",
  "reach",
  "shares",
] as const satisfies readonly OrganicMetricField[];

type LinkedInShareStats = Readonly<Record<(typeof linkedInStatsFields)[number], number | null>>;

const unreportedShareStats: LinkedInShareStats = {
  clicks: null,
  comments: null,
  impressions: null,
  likes: null,
  reach: null,
  shares: null,
};

/** The statistics cover "a rolling 12-month window", so an older post is left out whatever it has. */
const statsWindowMs = 365 * 24 * 60 * 60 * 1000;

const zeroShareStats: LinkedInShareStats = {
  clicks: 0,
  comments: 0,
  impressions: 0,
  likes: 0,
  reach: 0,
  shares: 0,
};

/** LinkedIn says a like count "can become negative". */
const countOf = (value: number | undefined): number | null =>
  value === undefined || !Number.isFinite(value) ? null : Math.max(0, Math.trunc(value));

const toShareStats = (
  statistics: FindOrganizationalEntityShareStatisticsByOrganizationalEntityResponseElementsItemTotalShareStatistics,
): LinkedInShareStats => ({
  clicks: countOf(statistics.clickCount),
  comments: countOf(statistics.commentCount),
  impressions: countOf(statistics.impressionCount),
  likes: countOf(statistics.likeCount),
  reach: countOf(statistics.uniqueImpressionsCount),
  shares: countOf(statistics.shareCount),
});

interface PostStatsReading {
  readonly failedMetricFields: readonly OrganicMetricField[];
  /** `null` when the answer has nothing about the post. */
  readonly stats: LinkedInShareStats | null;
}

/**
 * The statistics of a page's posts, by URN. LinkedIn takes `shares` or `ugcPosts` in a request, not
 * both. With neither it answers for the page as a whole, and says nothing about any post.
 */
const readPostStats = ({
  credentials,
  httpClient,
  organizationUrn,
  postUrns,
}: {
  readonly credentials: ReturnType<typeof LinkedInCredentials.fromAccessToken>;
  readonly httpClient: HttpClient.HttpClient;
  readonly organizationUrn: string;
  readonly postUrns: readonly string[];
}): Effect.Effect<ReadonlyMap<string, PostStatsReading>, SocialAdapterError> => {
  const batchesOf = (pattern: RegExp) =>
    pipe(
      postUrns,
      Array.filter((urn) => pattern.test(urn)),
      Array.chunksOf(maxUrnsPerStatsRequest),
    );
  const batches = [
    ...batchesOf(shareUrnPattern).map((urns) => ({ filter: { shares: urns }, urns })),
    ...batchesOf(ugcPostUrnPattern).map((urns) => ({ filter: { ugcPosts: urns }, urns })),
  ];

  const readBatch = Effect.fnUntraced(function* ({ filter, urns }: (typeof batches)[number]) {
    const { failedMetricFields, rows } = yield* readInsightRows({
      credentials,
      httpClient,
      metricFields: linkedInStatsFields,
      platform: "linkedin",
      request: Effect.map(
        findOrganizationalEntityShareStatisticsByOrganizationalEntity({
          organizationalEntity: organizationUrn,
          ...filter,
        }),
        ({ elements }) => elements ?? [],
      ),
    });

    return urns.map((urn): readonly [string, PostStatsReading] => {
      const statistics = rows.find((row) => (row.share ?? row.ugcPost) === urn);

      return [
        urn,
        {
          failedMetricFields,
          stats:
            statistics === undefined ? null : toShareStats(statistics.totalShareStatistics ?? {}),
        },
      ];
    });
  });

  return Effect.forEach(batches, readBatch, { concurrency: 2 }).pipe(
    Effect.map((readings) => new Map(readings.flat())),
  );
};

/** Undoes `linkedInCommentary`, so a caption reads as it does on LinkedIn. */
const plainLinkedInText = (commentary: string): string =>
  commentary
    .replace(/\{hashtag\|\\?#\|([^}]*)\}/gu, "#$1")
    .replace(/@\[((?:\\.|[^\]\\])*)\]\([^)]*\)/gu, "@$1")
    .replace(/\\([|{}@[\]()<>\\*_~#])/gu, "$1");

/** "Shares that are not returned can be assumed to have counts of 0 for all statistics." */
const omittedStatsOf = (
  { failedMetricFields }: PostStatsReading,
  { nowMs, publishedAt }: { readonly nowMs: number; readonly publishedAt: number | undefined },
): LinkedInShareStats =>
  Array.isReadonlyArrayEmpty(failedMetricFields) &&
  publishedAt !== undefined &&
  nowMs - publishedAt < statsWindowMs
    ? zeroShareStats
    : unreportedShareStats;

const toLinkedInNativePost = ({
  nowMs,
  post,
  statsByUrn,
}: {
  readonly nowMs: number;
  readonly post: {
    readonly commentary?: string | undefined;
    readonly id: string;
    readonly publishedAt?: number | undefined;
  };
  readonly statsByUrn: ReadonlyMap<string, PostStatsReading>;
}): NativePostMetricRow => {
  const reading = statsByUrn.get(post.id) ?? null;
  const stats =
    reading === null
      ? unreportedShareStats
      : (reading.stats ?? omittedStatsOf(reading, { nowMs, publishedAt: post.publishedAt }));

  return {
    ...stats,
    caption: post.commentary === undefined ? null : plainLinkedInText(post.commentary),
    externalPostId: post.id,
    failedMetricFields: reading?.failedMetricFields ?? [],
    permalink: `https://www.linkedin.com/feed/update/${post.id}`,
    platform: "linkedin",
    publishedAtIso: DateTime.formatIso(DateTime.makeUnsafe(post.publishedAt ?? nowMs)),
    saves: null,
    source: "native",
    views: null,
  };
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

      const posts = pipe(
        response.elements ?? [],
        Array.map(({ commentary, id = "", publishedAt }) => ({ commentary, id, publishedAt })),
        Array.filter(({ id }) => id.length > 0),
      );
      const statsByUrn = yield* readPostStats({
        credentials: credentialsLayer,
        httpClient,
        organizationUrn: credentials.externalAccountId,
        postUrns: posts.map(({ id }) => id),
      });
      const nowMs = yield* Clock.currentTimeMillis;

      return posts.map((post) => toLinkedInNativePost({ nowMs, post, statsByUrn }));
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
