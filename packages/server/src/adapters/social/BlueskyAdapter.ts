import { createRecord, getRecord, uploadBlob } from "@distilled.cloud/bluesky/atproto-repo";
import { getAuthorFeed } from "@distilled.cloud/bluesky/bsky-feed";
import { getJobStatus, uploadVideo } from "@distilled.cloud/bluesky/bsky-video";
import * as BlueskyCredentials from "@distilled.cloud/bluesky/Credentials";
import * as BlueskyRetry from "@distilled.cloud/bluesky/Retry";
import { extractBlueskyFacets } from "@peal/shared/PostText";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { fetchMediaBytes } from "./MediaFetch.ts";
import type { PollStepResult, PublishPostInput, SocialPlatformAdapter } from "./SocialAdapter.ts";
import {
  SocialAdapterError,
  pollUntilReady,
  runDistilled,
  runPrePublishDistilled,
} from "./SocialAdapter.ts";

export { extractBlueskyFacets, type BlueskyFacet } from "@peal/shared/PostText";

const makeBlueskySessionLayer = (
  accessJwt: Redacted.Redacted<string>,
  did: string,
  service?: string,
) =>
  Layer.succeed(
    BlueskyCredentials.Credentials,
    Effect.succeed({
      accessJwt,
      did,
      service: service ?? BlueskyCredentials.DEFAULT_SERVICE,
    }),
  );

const POST_COLLECTION = "app.bsky.feed.post";
/** The protocol's own limits: a record key has at most 512 characters, a content ID about 60. */
const RECORD_KEY_RE = /^[A-Za-z0-9._:~-]{1,512}$/u;
const CONTENT_ID_RE = /^[\w+/=-]{1,256}$/u;

/** How long the files of a post may take, from download to the end of the server's processing. */
const MEDIA_BUDGET = "5 minutes";
/** When this has passed since the first post of a thread, no further part is sent. */
const THREAD_BUDGET_MS = 90_000;

const parseAtUri = (
  uri: string,
): { readonly collection: string; readonly repo: string; readonly rkey: string } | null => {
  if (!uri.startsWith("at://")) {
    return null;
  }

  const parts = uri.slice("at://".length).split("/");
  const [repo, collection, rkey] = parts;
  if (repo === undefined || collection === undefined || rkey === undefined) {
    return null;
  }

  return { collection, repo, rkey };
};

/** The record key of one of the account's own posts, or `null` for any other address. */
const ownPostRecordKey = (uri: string, did: string): string | null => {
  const prefix = `at://${did}/${POST_COLLECTION}/`;
  const recordKey = uri.startsWith(prefix) ? uri.slice(prefix.length) : "";

  return RECORD_KEY_RE.test(recordKey) ? recordKey : null;
};

interface CreatedPost {
  readonly recordKey: string;
  readonly ref: { readonly cid: string; readonly uri: string };
}

/**
 * Checks the reply to `createRecord` before Peal keeps any of it. The post may exist, so a reply
 * that makes no sense is as uncertain as one that never came.
 */
const readCreatedPost = (
  reply: { readonly cid: string; readonly uri: string },
  did: string,
): Effect.Effect<CreatedPost, SocialAdapterError> => {
  const recordKey = ownPostRecordKey(reply.uri, did);

  return recordKey === null || !CONTENT_ID_RE.test(reply.cid)
    ? Effect.fail(
        new SocialAdapterError({
          kind: "network_error",
          platform: "bluesky",
          reason: "The Bluesky server returned an address that is not a post of this account",
        }),
      )
    : Effect.succeed({ recordKey, ref: { cid: reply.cid, uri: reply.uri } });
};

export interface BlueskyHttpClients {
  /** JSON calls to the account's server. */
  readonly apiClient: HttpClient.HttpClient;
  /** Downloads of the post's media. */
  readonly mediaClient: HttpClient.HttpClient;
  /** Media uploads to the account's server, which take longer but answer with short JSON. */
  readonly uploadClient: HttpClient.HttpClient;
}

const buildBlueskySelfLabelsField = (targetOptions: PublishPostInput["targetOptions"]) => {
  if (targetOptions.platform !== "bluesky" || targetOptions.contentLabel === undefined) {
    return {};
  }

  return {
    labels: {
      $type: "com.atproto.label.defs#selfLabels" as const,
      values: [{ val: targetOptions.contentLabel }],
    },
  };
};

/**
 * Bluesky adapter powered by `@distilled.cloud/bluesky` (`atproto-repo`, `bsky-feed`, `bsky-video`):
 * - Creates `app.bsky.feed.post` records with binary image blobs (`uploadBlob`), binary video (`uploadVideo` + `getJobStatus`), or external link cards + thread reply refs
 * - Verifies live ATProto record availability (`getRecord`)
 * - Fetches Day-1 native post analytics (`getAuthorFeed`)
 */
export const makeBlueskyAdapter = ({
  apiClient,
  mediaClient,
  uploadClient,
}: BlueskyHttpClients): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = makeBlueskySessionLayer(
      credentials.accessToken,
      credentials.externalAccountId,
      credentials.serviceUrl,
    );

    const feed = yield* runDistilled(
      "bluesky",
      creds,
      apiClient,
      getAuthorFeed({
        actor: credentials.externalAccountId,
        limit,
      }),
    );

    const handleSlug = credentials.handle.replace(/^@/, "");

    return (feed.feed ?? []).slice(0, limit).flatMap((item) => {
      // A feed also lists posts the account reposted, which aren't its own.
      const recordKey = ownPostRecordKey(item.post.uri, credentials.externalAccountId);
      if (recordKey === null) {
        return [];
      }

      return [
        {
          clicks: null,
          comments: item.post.replyCount ?? 0,
          externalPostId: item.post.uri,
          impressions: null,
          likes: item.post.likeCount ?? 0,
          permalink: `https://bsky.app/profile/${handleSlug}/post/${recordKey}`,
          platform: "bluesky" as const,
          publishedAtIso: item.post.indexedAt,
          reach: null,
          saves: null,
          shares: item.post.repostCount ?? 0,
          source: "native" as const,
          views: null,
        },
      ];
    });
  }),

  platform: "bluesky",

  publish: Effect.fn(function* (input) {
    const creds = makeBlueskySessionLayer(
      input.credentials.accessToken,
      input.credentials.externalAccountId,
      input.credentials.serviceUrl,
    );

    const nowMs = yield* Clock.currentTimeMillis;
    const createdAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const linkCard = input.linkCard;
    const videoAsset = input.media.find((item) => item.mimeType.startsWith("video/"));
    const imageAssets = input.media.filter((item) => item.mimeType.startsWith("image/"));

    type BlueskyEmbed =
      | {
          readonly $type: "app.bsky.embed.video";
          readonly alt?: string;
          readonly video: unknown;
        }
      | {
          readonly $type: "app.bsky.embed.images";
          readonly images: ReadonlyArray<{ readonly alt: string; readonly image: unknown }>;
        }
      | {
          readonly $type: "app.bsky.embed.external";
          readonly external: {
            readonly description: string;
            readonly title: string;
            readonly uri: string;
          };
        };

    const uploadMedia = Effect.gen(function* (): Effect.fn.Return<
      BlueskyEmbed | undefined,
      SocialAdapterError
    > {
      if (videoAsset !== undefined) {
        const bytes = yield* fetchMediaBytes(
          mediaClient,
          "bluesky",
          videoAsset.url,
          input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined,
        );
        const uploadRes = yield* runPrePublishDistilled(
          "bluesky",
          creds,
          uploadClient,
          uploadVideo({
            body: bytes,
            contentType: videoAsset.mimeType,
            did: input.credentials.externalAccountId,
            name: "clip.mp4",
          }),
        );

        let blob = uploadRes.blob;
        if (blob === undefined && uploadRes.jobId.length > 0) {
          blob = yield* pollUntilReady<NonNullable<typeof uploadRes.blob>>({
            label: `Bluesky video job ${uploadRes.jobId}`,
            platform: "bluesky",
            poll: () =>
              runPrePublishDistilled(
                "bluesky",
                creds,
                apiClient,
                getJobStatus({ jobId: uploadRes.jobId }),
              ).pipe(
                Effect.flatMap(
                  (
                    statusRes,
                  ): Effect.Effect<
                    PollStepResult<NonNullable<typeof uploadRes.blob>>,
                    SocialAdapterError
                  > => {
                    if (statusRes.jobStatus.state === "JOB_STATE_FAILED") {
                      return Effect.fail(
                        new SocialAdapterError({
                          kind: "media_rejected",
                          platform: "bluesky",
                          reason: `Bluesky video processing failed for job ${uploadRes.jobId}`,
                        }),
                      );
                    }

                    if (statusRes.jobStatus.blob !== undefined) {
                      return Effect.succeed({
                        _tag: "done",
                        value: statusRes.jobStatus.blob,
                      });
                    }

                    return Effect.succeed({ _tag: "pending" });
                  },
                ),
              ),
          });
        }

        if (blob === undefined) {
          return yield* new SocialAdapterError({
            kind: "pre_publish_error",
            platform: "bluesky",
            reason: `Bluesky video processing did not produce a ready blob for job ${uploadRes.jobId}`,
          });
        }

        return {
          $type: "app.bsky.embed.video" as const,
          ...(videoAsset.altText !== undefined ? { alt: videoAsset.altText } : {}),
          video: blob,
        };
      }
      if (imageAssets.length > 0) {
        const uploadedImages = yield* Effect.forEach(
          imageAssets.slice(0, 4),
          (asset) =>
            Effect.gen(function* () {
              const bytes = yield* fetchMediaBytes(
                mediaClient,
                "bluesky",
                asset.url,
                input.workspaceId !== undefined
                  ? { expectedWorkspaceId: input.workspaceId }
                  : undefined,
              );
              const blobRes = yield* runPrePublishDistilled(
                "bluesky",
                creds,
                uploadClient,
                uploadBlob({
                  body: bytes,
                  contentType: asset.mimeType,
                }),
              );

              return {
                alt: asset.altText ?? "",
                image: blobRes.blob,
              };
            }),
          { concurrency: 2 },
        );

        return {
          $type: "app.bsky.embed.images" as const,
          images: uploadedImages,
        };
      }

      return undefined;
    }).pipe(
      Effect.timeoutOrElse({
        duration: MEDIA_BUDGET,
        orElse: () =>
          Effect.fail(
            new SocialAdapterError({
              kind: "pre_publish_error",
              platform: "bluesky",
              reason: "The Bluesky server was too slow to take the files of this post",
            }),
          ),
      }),
    );

    const mediaEmbed = yield* uploadMedia;
    const linkCardEmbed: BlueskyEmbed | undefined =
      linkCard === undefined
        ? undefined
        : {
            $type: "app.bsky.embed.external",
            external: {
              description: linkCard.description,
              title: linkCard.title,
              uri: linkCard.url,
            },
          };
    const embed = mediaEmbed ?? linkCardEmbed;

    const langs =
      input.targetOptions.platform === "bluesky" && input.targetOptions.languages !== undefined
        ? [...input.targetOptions.languages]
        : ["en"];

    const rootFacets = extractBlueskyFacets(input.text);

    const did = input.credentials.externalAccountId;
    const root = yield* runDistilled(
      "bluesky",
      creds,
      apiClient,
      createRecord({
        collection: POST_COLLECTION,
        record: {
          $type: POST_COLLECTION,
          createdAt,
          ...(embed !== undefined ? { embed } : {}),
          ...(rootFacets.length > 0 ? { facets: rootFacets } : {}),
          ...buildBlueskySelfLabelsField(input.targetOptions),
          langs,
          text: input.text,
        },
        repo: did,
      }).pipe(BlueskyRetry.none),
    ).pipe(Effect.flatMap((reply) => readCreatedPost(reply, did)));

    const threadIds: string[] = [root.ref.uri];
    const warnings: string[] = [];
    let parentRef = root.ref;
    const threadStartedMs = yield* Clock.currentTimeMillis;

    for (const [idx, part] of (input.threadParts ?? []).entries()) {
      const elapsedMs = (yield* Clock.currentTimeMillis) - threadStartedMs;
      if (elapsedMs > THREAD_BUDGET_MS) {
        warnings.push(
          `Root post published to Bluesky, but the server was too slow to take the thread from reply #${String(idx + 2)} on`,
        );
        break;
      }

      const partFacets = extractBlueskyFacets(part);

      const replyExit = yield* runDistilled(
        "bluesky",
        creds,
        apiClient,
        createRecord({
          collection: POST_COLLECTION,
          record: {
            $type: POST_COLLECTION,
            createdAt,
            ...(partFacets.length > 0 ? { facets: partFacets } : {}),
            langs,
            reply: {
              parent: parentRef,
              root: root.ref,
            },
            text: part,
          },
          repo: did,
        }).pipe(BlueskyRetry.none),
      ).pipe(
        Effect.flatMap((reply) => readCreatedPost(reply, did)),
        Effect.result,
      );

      if (replyExit._tag === "Failure") {
        // Mid-thread retry safety: preserve root post success instead of double-posting root on retry.
        warnings.push(
          `Root post published to Bluesky, but thread reply #${String(idx + 2)} failed: ${replyExit.failure.reason}`,
        );
        break;
      }

      parentRef = replyExit.success.ref;
      threadIds.push(parentRef.uri);
    }

    const handleSlug = input.credentials.handle.replace(/^@/, "");

    return {
      externalPostId: root.ref.uri,
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://bsky.app/profile/${handleSlug}/post/${root.recordKey}`,
      platform: "bluesky" as const,
      threadIds,
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const parsed = parseAtUri(externalPostId);
    if (parsed === null) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "bluesky",
        reason: `Invalid Bluesky AT-URI: ${externalPostId}`,
      });
    }

    const creds = makeBlueskySessionLayer(
      credentials.accessToken,
      credentials.externalAccountId,
      credentials.serviceUrl,
    );

    const record = yield* runDistilled(
      "bluesky",
      creds,
      apiClient,
      getRecord({
        collection: parsed.collection,
        repo: parsed.repo,
        rkey: parsed.rkey,
      }),
    );

    const handleSlug = credentials.handle.replace(/^@/, "");
    const ok = record.uri === externalPostId;

    return {
      externalPostId,
      permalink: `https://bsky.app/profile/${handleSlug}/post/${parsed.rkey}`,
      platform: "bluesky" as const,
      publiclyVisible: ok,
      verified: ok,
    };
  }),
});
