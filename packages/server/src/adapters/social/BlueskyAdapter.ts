import { createRecord, getRecord, uploadBlob } from "@distilled.cloud/bluesky/atproto-repo";
import { getAuthorFeed } from "@distilled.cloud/bluesky/bsky-feed";
import { getJobStatus, uploadVideo } from "@distilled.cloud/bluesky/bsky-video";
import * as BlueskyCredentials from "@distilled.cloud/bluesky/Credentials";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { fetchMediaBytes } from "./MediaFetch.ts";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, makeDistilledRunner, pollUntilReady } from "./SocialAdapter.ts";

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

export interface BlueskyFacet {
  readonly features: readonly (
    | { readonly $type: "app.bsky.richtext.facet#link"; readonly uri: string }
    | { readonly $type: "app.bsky.richtext.facet#tag"; readonly tag: string }
  )[];
  readonly index: { readonly byteEnd: number; readonly byteStart: number };
}

const utf8Encoder = new TextEncoder();
const BSKY_URL_RE = /https?:\/\/[^\s<>()[\]{}"']+/gu;
const BSKY_TAG_RE = /(?<![\p{L}\p{N}_&#])#([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu;
const TRAILING_URL_PUNCT_RE = /[.,!?;:]+$/u;

/**
 * Extracts ATProto rich-text facets (`link` and `tag`) using exact UTF-8 byte offsets
 * so links and hashtags remain clickable even after multi-byte emoji or CJK characters.
 */
export const extractBlueskyFacets = (text: string): readonly BlueskyFacet[] => {
  const facets: BlueskyFacet[] = [];

  for (const match of text.matchAll(BSKY_URL_RE)) {
    const uri = match[0].replace(TRAILING_URL_PUNCT_RE, "");
    if (uri.length === 0) {
      continue;
    }

    const byteStart = utf8Encoder.encode(text.slice(0, match.index)).byteLength;
    const byteEnd = byteStart + utf8Encoder.encode(uri).byteLength;
    facets.push({
      features: [{ $type: "app.bsky.richtext.facet#link", uri }],
      index: { byteEnd, byteStart },
    });
  }

  for (const match of text.matchAll(BSKY_TAG_RE)) {
    const tag = match[1];
    if (tag === undefined || tag.length === 0 || tag.length > 64) {
      continue;
    }

    const byteStart = utf8Encoder.encode(text.slice(0, match.index)).byteLength;
    const byteEnd = byteStart + utf8Encoder.encode(match[0]).byteLength;

    if (
      facets.some(
        (existing) => byteStart < existing.index.byteEnd && byteEnd > existing.index.byteStart,
      )
    ) {
      continue;
    }

    facets.push({
      features: [{ $type: "app.bsky.richtext.facet#tag", tag }],
      index: { byteEnd, byteStart },
    });
  }

  return facets.toSorted((a, b) => a.index.byteStart - b.index.byteStart);
};

const parseAtUri = (
  uri: string,
): { readonly collection: string; readonly repo: string; readonly rkey: string } | null => {
  if (!uri.startsWith("at://")) {
    return null;
  }

  const [repo, collection, rkey] = uri.slice("at://".length).split("/");
  if (repo === undefined || collection === undefined || rkey === undefined) {
    return null;
  }

  return { collection, repo, rkey };
};

/**
 * Bluesky adapter powered by `@distilled.cloud/bluesky` (`atproto-repo`, `bsky-feed`, `bsky-video`):
 * - Creates `app.bsky.feed.post` records with binary image blobs (`uploadBlob`), binary video (`uploadVideo` + `getJobStatus`), or external link cards + thread reply refs
 * - Verifies live ATProto record availability (`getRecord`)
 * - Fetches Day-1 native post analytics (`getAuthorFeed`)
 */
export const makeBlueskyAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const run = makeDistilledRunner(
      "bluesky",
      httpClient,
      makeBlueskySessionLayer(
        credentials.accessToken,
        credentials.externalAccountId,
        credentials.serviceUrl,
      ),
    );

    const feed = yield* run(
      getAuthorFeed({
        actor: credentials.externalAccountId,
        limit,
      }),
    );

    const handleSlug = credentials.handle.replace(/^@/, "");

    return (feed.feed ?? []).map((item) => {
      const rkey = parseAtUri(item.post.uri)?.rkey ?? "latest";

      return {
        clicks: 0,
        comments: item.post.replyCount ?? 0,
        externalPostId: item.post.uri,
        impressions: 0,
        likes: item.post.likeCount ?? 0,
        permalink: `https://bsky.app/profile/${handleSlug}/post/${rkey}`,
        platform: "bluesky" as const,
        publishedAtIso: item.post.indexedAt,
        shares: item.post.repostCount ?? 0,
        source: "native" as const,
      };
    });
  }),

  platform: "bluesky",

  publish: Effect.fn(function* (input) {
    const run = makeDistilledRunner(
      "bluesky",
      httpClient,
      makeBlueskySessionLayer(
        input.credentials.accessToken,
        input.credentials.externalAccountId,
        input.credentials.serviceUrl,
      ),
    );

    const nowMs = yield* Clock.currentTimeMillis;
    const createdAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const linkCard = input.linkCard;
    const videoAsset = input.media.find((item) => item.mimeType.startsWith("video/"));
    const imageAssets = input.media.filter((item) => item.mimeType.startsWith("image/"));
    const fetchOpts =
      input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined;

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

    let embed: BlueskyEmbed | undefined;

    if (videoAsset !== undefined) {
      const bytes = yield* fetchMediaBytes(httpClient, "bluesky", videoAsset.url, fetchOpts);
      const uploadRes = yield* run(
        uploadVideo({
          body: bytes,
          contentType: videoAsset.mimeType,
          did: input.credentials.externalAccountId,
          name: "clip.mp4",
        }),
      );

      let blob: unknown = uploadRes.blob;
      if (blob === undefined && uploadRes.jobId.length > 0) {
        blob = yield* pollUntilReady<unknown>({
          maxAttempts: 20,
          onTimeout: {
            _tag: "Fail",
            reason: `Bluesky video processing did not produce a ready blob for job ${uploadRes.jobId}`,
          },
          platform: "bluesky",
          poll: () =>
            Effect.map(run(getJobStatus({ jobId: uploadRes.jobId })), (statusRes) => {
              if (statusRes.jobStatus.state === "JOB_STATE_FAILED") {
                return {
                  _tag: "Failed" as const,
                  reason: `Bluesky video processing failed for job ${uploadRes.jobId}`,
                };
              }
              if (statusRes.jobStatus.blob !== undefined) {
                return { _tag: "Done" as const, value: statusRes.jobStatus.blob };
              }
              return { _tag: "Pending" as const };
            }),
        });
      }

      if (blob === undefined) {
        return yield* new SocialAdapterError({
          kind: "media_rejected",
          platform: "bluesky",
          reason: `Bluesky video processing did not produce a ready blob for job ${uploadRes.jobId}`,
        });
      }

      embed = {
        $type: "app.bsky.embed.video",
        ...(videoAsset.altText !== undefined ? { alt: videoAsset.altText } : {}),
        video: blob,
      };
    } else if (imageAssets.length > 0) {
      const uploadedImages = yield* Effect.forEach(
        imageAssets.slice(0, 4),
        (asset) =>
          Effect.gen(function* () {
            const bytes = yield* fetchMediaBytes(httpClient, "bluesky", asset.url, fetchOpts);
            const blobRes = yield* run(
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

      embed = {
        $type: "app.bsky.embed.images",
        images: uploadedImages,
      };
    } else if (linkCard !== undefined) {
      embed = {
        $type: "app.bsky.embed.external",
        external: {
          description: linkCard.description,
          title: linkCard.title,
          uri: linkCard.url,
        },
      };
    }

    const langs =
      input.targetOptions.platform === "bluesky" && input.targetOptions.languages !== undefined
        ? [...input.targetOptions.languages]
        : ["en"];

    const rootFacets = extractBlueskyFacets(input.text);
    const rootCreated = yield* run(
      createRecord({
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          createdAt,
          ...(embed !== undefined ? { embed } : {}),
          ...(rootFacets.length > 0 ? { facets: rootFacets } : {}),
          langs,
          text: input.text,
        },
        repo: input.credentials.externalAccountId,
      }),
    );

    const threadIds: string[] = [rootCreated.uri];
    const warnings: string[] = [];
    let parentRef = { cid: rootCreated.cid, uri: rootCreated.uri };
    const rootRef = { cid: rootCreated.cid, uri: rootCreated.uri };

    for (const [idx, part] of (input.threadParts ?? []).entries()) {
      const partFacets = extractBlueskyFacets(part);

      const replyExit = yield* run(
        createRecord({
          collection: "app.bsky.feed.post",
          record: {
            $type: "app.bsky.feed.post",
            createdAt,
            ...(partFacets.length > 0 ? { facets: partFacets } : {}),
            langs,
            reply: { parent: parentRef, root: rootRef },
            text: part,
          },
          repo: input.credentials.externalAccountId,
        }),
      ).pipe(Effect.result);

      if (replyExit._tag === "Failure") {
        // Mid-thread retry safety: preserve root post success instead of double-posting root on retry.
        warnings.push(
          `Root post published to Bluesky, but thread reply #${String(idx + 2)} failed: ${replyExit.failure.reason}`,
        );
        break;
      }

      const replyCreated = replyExit.success;
      threadIds.push(replyCreated.uri);
      parentRef = { cid: replyCreated.cid, uri: replyCreated.uri };
    }

    const rkey = parseAtUri(rootCreated.uri)?.rkey ?? "latest";
    const handleSlug = input.credentials.handle.replace(/^@/, "");

    return {
      externalPostId: rootCreated.uri,
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://bsky.app/profile/${handleSlug}/post/${rkey}`,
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

    const run = makeDistilledRunner(
      "bluesky",
      httpClient,
      makeBlueskySessionLayer(
        credentials.accessToken,
        credentials.externalAccountId,
        credentials.serviceUrl,
      ),
    );

    const record = yield* run(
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
