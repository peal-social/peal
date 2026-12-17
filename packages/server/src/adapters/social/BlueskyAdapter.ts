import { createRecord, getRecord, uploadBlob } from "@distilled.cloud/bluesky/atproto-repo";
import { getAuthorFeed } from "@distilled.cloud/bluesky/bsky-feed";
import { getJobStatus, uploadVideo } from "@distilled.cloud/bluesky/bsky-video";
import * as BlueskyCredentials from "@distilled.cloud/bluesky/Credentials";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { fetchMediaBytes } from "./MediaFetch.ts";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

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

const BSKY_URL_RE = /https?:\/\/[^\s<>()[\]{}"']+/gu;
const BSKY_TAG_RE = /(?<![\p{L}\p{N}_&#])#([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu;

const isTrailingUrlPunctCode = (code: number): boolean =>
  code === 46 || // '.'
  code === 44 || // ','
  code === 33 || // '!'
  code === 63 || // '?'
  code === 59 || // ';'
  code === 58; // ':'

const trimTrailingUrlPunct = (raw: string): string => {
  let end = raw.length;
  while (end > 0 && isTrailingUrlPunctCode(raw.charCodeAt(end - 1))) {
    end -= 1;
  }
  return end === raw.length ? raw : raw.slice(0, end);
};

/**
 * Extracts ATProto rich-text facets (`link` and `tag`) using exact UTF-8 byte offsets
 * so links and hashtags remain clickable even after multi-byte emoji or CJK characters.
 */
export const extractBlueskyFacets = (text: string): readonly BlueskyFacet[] => {
  const hasHttp = text.includes("http");
  const hasHash = text.includes("#");
  if (!hasHttp && !hasHash) {
    return [];
  }

  const facets: BlueskyFacet[] = [];

  if (hasHttp) {
    let lastCharIdx = 0;
    let lastByteOffset = 0;
    for (const match of text.matchAll(BSKY_URL_RE)) {
      const raw = match[0];
      const uri = trimTrailingUrlPunct(raw);

      if (uri.length === 0) {
        continue;
      }

      const idx = match.index;
      if (idx > lastCharIdx) {
        lastByteOffset += Buffer.byteLength(text.slice(lastCharIdx, idx), "utf8");
        lastCharIdx = idx;
      }

      const byteStart = lastByteOffset;
      const byteEnd = byteStart + Buffer.byteLength(uri, "utf8");
      facets.push({
        features: [{ $type: "app.bsky.richtext.facet#link", uri }],
        index: { byteEnd, byteStart },
      });
    }
  }

  if (hasHash) {
    let lastCharIdx = 0;
    let lastByteOffset = 0;
    for (const match of text.matchAll(BSKY_TAG_RE)) {
      const tag = match[1];
      if (tag === undefined || tag.length === 0 || tag.length > 64) {
        continue;
      }

      const idx = match.index;
      if (idx > lastCharIdx) {
        lastByteOffset += Buffer.byteLength(text.slice(lastCharIdx, idx), "utf8");
        lastCharIdx = idx;
      }

      const byteStart = lastByteOffset;
      const byteEnd = byteStart + Buffer.byteLength(match[0], "utf8");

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
  }

  return facets.length > 1
    ? facets.toSorted((a, b) => a.index.byteStart - b.index.byteStart)
    : facets;
};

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

/**
 * Bluesky adapter powered by `@distilled.cloud/bluesky` (`atproto-repo`, `bsky-feed`, `bsky-video`):
 * - Creates `app.bsky.feed.post` records with binary image blobs (`uploadBlob`), binary video (`uploadVideo` + `getJobStatus`), or external link cards + thread reply refs
 * - Verifies live ATProto record availability (`getRecord`)
 * - Fetches Day-1 native post analytics (`getAuthorFeed`)
 */
export const makeBlueskyAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = makeBlueskySessionLayer(
      credentials.accessToken,
      credentials.externalAccountId,
      credentials.serviceUrl,
    );

    const feed = yield* getAuthorFeed({
      actor: credentials.externalAccountId,
      limit,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("bluesky", String(err))),
    );

    const handleSlug = credentials.handle.replace(/^@/, "");

    return (feed.feed ?? []).map((item) => {
      const parsed = parseAtUri(item.post.uri);
      const rkey = parsed?.rkey ?? "latest";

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

    let embed: BlueskyEmbed | undefined;

    if (videoAsset !== undefined) {
      const bytes = yield* fetchMediaBytes(
        httpClient,
        "bluesky",
        videoAsset.url,
        input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined,
      );
      const uploadRes = yield* uploadVideo({
        body: bytes,
        contentType: videoAsset.mimeType,
        did: input.credentials.externalAccountId,
        name: "clip.mp4",
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("bluesky", String(err))),
      );

      let blob = uploadRes.blob;
      if (blob === undefined && uploadRes.jobId.length > 0) {
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const statusRes = yield* getJobStatus({ jobId: uploadRes.jobId }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.mapError((err) => classifyDistilledError("bluesky", String(err))),
          );

          if (statusRes.jobStatus.state === "JOB_STATE_FAILED") {
            return yield* new SocialAdapterError({
              kind: "media_rejected",
              platform: "bluesky",
              reason: `Bluesky video processing failed for job ${uploadRes.jobId}`,
            });
          }

          blob = statusRes.jobStatus.blob;
          if (blob !== undefined) {
            break;
          }

          if (attempt < 19) {
            let backoffMs = 2000;
            if (attempt < 2) {
              backoffMs = 250;
            } else if (attempt < 6) {
              backoffMs = 1000;
            }
            yield* Effect.sleep(Duration.millis(backoffMs));
          }
        }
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
            const bytes = yield* fetchMediaBytes(
              httpClient,
              "bluesky",
              asset.url,
              input.workspaceId !== undefined
                ? { expectedWorkspaceId: input.workspaceId }
                : undefined,
            );
            const blobRes = yield* uploadBlob({
              body: bytes,
              contentType: asset.mimeType,
            }).pipe(
              Effect.provide(creds),
              Effect.provideService(HttpClient.HttpClient, httpClient),
              Effect.mapError((err) => classifyDistilledError("bluesky", String(err))),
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

    const rootCreated = yield* createRecord({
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
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("bluesky", String(err))),
    );

    const threadIds: string[] = [rootCreated.uri];
    const warnings: string[] = [];
    let parentRef = { cid: rootCreated.cid, uri: rootCreated.uri };
    const rootRef = { cid: rootCreated.cid, uri: rootCreated.uri };

    for (const [idx, part] of (input.threadParts ?? []).entries()) {
      const partFacets = extractBlueskyFacets(part);

      const replyExit = yield* createRecord({
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          createdAt,
          ...(partFacets.length > 0 ? { facets: partFacets } : {}),
          langs,
          reply: {
            parent: parentRef,
            root: rootRef,
          },
          text: part,
        },
        repo: input.credentials.externalAccountId,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("bluesky", String(err))),
        Effect.result,
      );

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

    const parsed = parseAtUri(rootCreated.uri);
    const rkey = parsed?.rkey ?? "latest";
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

    const creds = makeBlueskySessionLayer(
      credentials.accessToken,
      credentials.externalAccountId,
      credentials.serviceUrl,
    );

    const record = yield* getRecord({
      collection: parsed.collection,
      repo: parsed.repo,
      rkey: parsed.rkey,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("bluesky", String(err))),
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
