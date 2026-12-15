import { createRecord, getRecord } from "@distilled.cloud/bluesky/atproto-repo";
import { getAuthorFeed } from "@distilled.cloud/bluesky/bsky-feed";
import * as BlueskyCredentials from "@distilled.cloud/bluesky/Credentials";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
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
 * Bluesky adapter powered by `@distilled.cloud/bluesky` (`atproto-repo` + `bsky-feed`):
 * - Creates `app.bsky.feed.post` records with optional external link-card embed & thread reply refs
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

    return feed.feed.map((item) => {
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

    const embed =
      linkCard !== undefined
        ? {
            $type: "app.bsky.embed.external",
            external: {
              description: linkCard.description,
              title: linkCard.title,
              uri: linkCard.url,
            },
          }
        : undefined;

    const langs =
      input.targetOptions.platform === "bluesky" && input.targetOptions.languages !== undefined
        ? [...input.targetOptions.languages]
        : ["en"];

    const rootCreated = yield* createRecord({
      collection: "app.bsky.feed.post",
      record: {
        $type: "app.bsky.feed.post",
        createdAt,
        ...(embed !== undefined ? { embed } : {}),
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
    let parentRef = { cid: rootCreated.cid, uri: rootCreated.uri };
    const rootRef = { cid: rootCreated.cid, uri: rootCreated.uri };

    for (const part of input.threadParts ?? []) {
      const replyCreated = yield* createRecord({
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          createdAt,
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
      );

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
      warnings: [],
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
