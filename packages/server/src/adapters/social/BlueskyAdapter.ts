import { resolveHandle } from "@distilled.cloud/bluesky/atproto-identity";
import {
  applyWrites,
  createRecord,
  getRecord,
  uploadBlob,
} from "@distilled.cloud/bluesky/atproto-repo";
import { getServiceAuth } from "@distilled.cloud/bluesky/atproto-server";
import { getAuthorFeed } from "@distilled.cloud/bluesky/bsky-feed";
import { getJobStatus, uploadVideo } from "@distilled.cloud/bluesky/bsky-video";
import * as BlueskyCredentials from "@distilled.cloud/bluesky/Credentials";
import * as BlueskyRetry from "@distilled.cloud/bluesky/Retry";
import { blueskyHandlesIn, extractBlueskyFacets } from "@peal/shared/PostText";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { DidDocumentSchema, didDocumentUrl, pdsUrlOf } from "../../http/oauth/blueskyIdentity.ts";
import { BLUESKY_ENTRYWAY_ORIGIN } from "../../shared/BlueskyServers.ts";
import { fetchMediaBytes } from "./MediaFetch.ts";
import type { PollStepResult, PublishPostInput, SocialPlatformAdapter } from "./SocialAdapter.ts";
import {
  SocialAdapterError,
  pollUntilReady,
  requireValidOptions,
  runDistilled,
  runPrePublishDistilled,
} from "./SocialAdapter.ts";

export { extractBlueskyFacets, type BlueskyFacet } from "@peal/shared/PostText";

const makeBlueskySessionLayer = (
  accessJwt: Redacted.Redacted<string>,
  { did, service }: { readonly did: string; readonly service?: string | undefined },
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
const BLUESKY_VIDEO_SERVICE_URL = "https://video.bsky.app";
const BLUESKY_VIDEO_UPLOAD_LXM = "com.atproto.repo.uploadBlob";
/** 10 minutes: covers the 5-minute media budget while staying below the PDS 30-minute Service Auth cap. */
const BLUESKY_VIDEO_SERVICE_AUTH_TTL_SECONDS = 10 * 60;
/** The protocol's own limits: a record key has at most 512 characters, a content ID about 60. */
const RECORD_KEY_RE = /^[A-Za-z0-9._:~-]{1,512}$/u;
const CONTENT_ID_RE = /^[\w+/=-]{1,256}$/u;

const BlueskyDidDocumentFromJson = Schema.fromJsonString(DidDocumentSchema);

const pdsServiceDidOf = (input: {
  readonly apiClient: HttpClient.HttpClient;
  readonly did: string;
  readonly serviceUrl: string | undefined;
}): Effect.Effect<string, SocialAdapterError> =>
  Effect.gen(function* () {
    const rawServiceUrl = input.serviceUrl ?? BlueskyCredentials.DEFAULT_SERVICE;
    if (!URL.canParse(rawServiceUrl)) {
      return yield* new SocialAdapterError({
        kind: "pre_publish_error",
        platform: "bluesky",
        reason: `Invalid Bluesky PDS service URL: ${rawServiceUrl}`,
      });
    }

    const parsedService = new URL(rawServiceUrl);
    if (parsedService.origin !== BLUESKY_ENTRYWAY_ORIGIN) {
      return `did:web:${parsedService.hostname}`;
    }

    // Default Bluesky accounts store the entryway (`https://bsky.social`), while video.bsky.app
    // requires the Service Auth audience (`aud`) to match the account's actual PDS DID.
    const docUrl = didDocumentUrl(input.did);
    if (docUrl === null) {
      return yield* new SocialAdapterError({
        kind: "pre_publish_error",
        platform: "bluesky",
        reason: `Cannot resolve Bluesky PDS DID for unrecognized account DID: ${input.did}`,
      });
    }

    const unavailable = new SocialAdapterError({
      kind: "pre_publish_error",
      platform: "bluesky",
      reason: `Could not resolve Bluesky PDS from DID document for ${input.did}`,
    });
    const response = yield* input.apiClient
      .execute(
        HttpClientRequest.get(docUrl).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
        ),
      )
      .pipe(Effect.mapError(() => unavailable));
    if (response.status < 200 || response.status >= 300) {
      return yield* unavailable;
    }

    const bodyText = yield* response.text.pipe(Effect.mapError(() => unavailable));
    const maybeDoc = Schema.decodeOption(BlueskyDidDocumentFromJson)(bodyText);
    if (Option.isNone(maybeDoc)) {
      return yield* unavailable;
    }

    const pds = pdsUrlOf(maybeDoc.value);
    if (pds === null) {
      return yield* unavailable;
    }

    return `did:web:${pds.hostname}`;
  });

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

/** How long the lookup of everyone a thread mentions may take. */
const MENTIONS_BUDGET = "20 seconds";

/**
 * Finds the accounts behind the handles of a post, so its mentions link to them and tell them. A
 * handle nobody has stays plain text. So does one the server can't look up right now, unless the
 * people mentioned are the ones who may reply: then the post waits.
 */
const resolveMentions = (input: {
  readonly creds: ReturnType<typeof makeBlueskySessionLayer>;
  readonly httpClient: HttpClient.HttpClient;
  readonly isNeeded: boolean;
  readonly texts: readonly string[];
}): Effect.Effect<Readonly<Record<string, string>>, SocialAdapterError> => {
  const { creds, httpClient, isNeeded, texts } = input;

  return Effect.forEach(
    blueskyHandlesIn(texts.join("\n")),
    (handle) =>
      runPrePublishDistilled(
        "bluesky",
        creds,
        httpClient,
        resolveHandle({ handle }).pipe(BlueskyRetry.none),
      ).pipe(
        Effect.map(({ did }) => [[handle, did]] as const),
        Effect.catchIf(
          (error) => error.kind === "content_rejected" || !isNeeded,
          () => Effect.succeed([]),
        ),
      ),
    { concurrency: 4 },
  ).pipe(
    Effect.map((found) => Object.fromEntries(found.flat())),
    Effect.timeoutOrElse({
      duration: MENTIONS_BUDGET,
      orElse: () =>
        isNeeded
          ? Effect.fail(
              new SocialAdapterError({
                kind: "pre_publish_error",
                platform: "bluesky",
                reason: "The Bluesky server was too slow to look up the people this post mentions",
              }),
            )
          : Effect.succeed({}),
    }),
  );
};

/** Everyone a thread mentions, once it is sure that the people who may reply are among them. */
const mentionsOf = (
  { targetOptions, text, threadParts = [] }: PublishPostInput,
  credentials: ReturnType<typeof makeBlueskySessionLayer>,
  httpClient: HttpClient.HttpClient,
) =>
  Effect.gen(function* () {
    const isNeeded =
      targetOptions.platform === "bluesky" &&
      targetOptions.replies === "limited" &&
      targetOptions.replyMentioned === true;
    const mentions = yield* resolveMentions({
      creds: credentials,
      httpClient,
      isNeeded,
      texts: [text, ...threadParts],
    });
    if (isNeeded && !blueskyHandlesIn(text).some((handle) => handle in mentions)) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "bluesky",
        reason: "Only people this post mentions may reply, and Bluesky knows none of their handles",
      });
    }

    return mentions;
  });

const THREADGATE = "app.bsky.feed.threadgate";
const POSTGATE = "app.bsky.feed.postgate";
const TID_DIGITS = "234567abcdefghijklmnopqrstuvwxyz";

/** Who may reply, as Bluesky's own rules. An empty list is nobody, and no list is everyone. */
const replyRulesOf = (targetOptions: PublishPostInput["targetOptions"]) => {
  if (
    targetOptions.platform !== "bluesky" ||
    (targetOptions.replies ?? "everyone") === "everyone"
  ) {
    return undefined;
  }
  if (targetOptions.replies === "nobody") {
    return [];
  }

  return [
    ...(targetOptions.replyFollowers === true ? [{ $type: `${THREADGATE}#followerRule` }] : []),
    ...(targetOptions.replyFollowing === true ? [{ $type: `${THREADGATE}#followingRule` }] : []),
    ...(targetOptions.replyMentioned === true ? [{ $type: `${THREADGATE}#mentionRule` }] : []),
  ];
};

/** A record key in the protocol's own format: the time in microseconds and a random clock id. */
const makeRecordKey = Effect.gen(function* () {
  const nowMs = yield* Clock.currentTimeMillis;
  const clockId = yield* Random.nextIntBetween(0, 1024);
  let rest = BigInt(nowMs) * 1000n * 1024n + BigInt(clockId);
  let key = "";
  for (let digit = 0; digit < 13; digit += 1) {
    key = `${TID_DIGITS[Number(rest % 32n)] ?? ""}${key}`;
    rest /= 32n;
  }

  return key;
});

/** A post, or a record that limits one. */
interface PostRecord {
  readonly $type: string;
  readonly allow?: ReadonlyArray<{ readonly $type: string }>;
  readonly createdAt: string;
  readonly embeddingRules?: ReadonlyArray<{ readonly $type: string }>;
  readonly post?: string;
}

/**
 * Creates one post, together with the records that limit who may reply to it or quote it. They go
 * in one write, so the post is never out without its limits: the server takes all of it or nothing.
 */
const createPost = (input: {
  readonly creds: ReturnType<typeof makeBlueskySessionLayer>;
  readonly did: string;
  readonly disableQuotes: boolean;
  readonly httpClient: HttpClient.HttpClient;
  readonly record: PostRecord;
  readonly replyRules: ReturnType<typeof replyRulesOf>;
}): Effect.Effect<CreatedPost, SocialAdapterError> =>
  Effect.gen(function* () {
    const { creds, did, disableQuotes, httpClient, record, replyRules } = input;
    if (replyRules === undefined && !disableQuotes) {
      const reply = yield* runDistilled(
        "bluesky",
        creds,
        httpClient,
        createRecord({ collection: POST_COLLECTION, record, repo: did }).pipe(BlueskyRetry.none),
      );

      return yield* readCreatedPost(reply, did);
    }

    const rkey = yield* makeRecordKey;
    const create = (value: PostRecord) => ({
      $type: "com.atproto.repo.applyWrites#create" as const,
      collection: value.$type,
      rkey,
      value,
    });
    const limits = {
      createdAt: record.createdAt,
      post: `at://${did}/${POST_COLLECTION}/${rkey}`,
    };
    const { results } = yield* runDistilled(
      "bluesky",
      creds,
      httpClient,
      applyWrites({
        repo: did,
        writes: [
          create(record),
          ...(replyRules !== undefined
            ? [create({ $type: THREADGATE, ...limits, allow: replyRules })]
            : []),
          ...(disableQuotes
            ? [
                create({
                  $type: POSTGATE,
                  ...limits,
                  embeddingRules: [{ $type: `${POSTGATE}#disableRule` }],
                }),
              ]
            : []),
        ],
      }).pipe(BlueskyRetry.none),
    );
    const created = results?.[0];

    return yield* readCreatedPost(
      created !== undefined && "uri" in created ? created : { cid: "", uri: "" },
      did,
    );
  });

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
    const credentialsLayer = makeBlueskySessionLayer(credentials.accessToken, {
      did: credentials.externalAccountId,
      service: credentials.serviceUrl,
    });

    const feed = yield* runDistilled(
      "bluesky",
      credentialsLayer,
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
    yield* requireValidOptions(input);
    const credentials = makeBlueskySessionLayer(input.credentials.accessToken, {
      did: input.credentials.externalAccountId,
      service: input.credentials.serviceUrl,
    });

    const mentions = yield* mentionsOf(input, credentials, apiClient);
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
        const pdsDid = yield* pdsServiceDidOf({
          apiClient,
          did: input.credentials.externalAccountId,
          serviceUrl: input.credentials.serviceUrl,
        });
        const authNowMs = yield* Clock.currentTimeMillis;
        const serviceAuth = yield* runPrePublishDistilled(
          "bluesky",
          credentials,
          apiClient,
          getServiceAuth({
            aud: pdsDid,
            exp: Math.floor(authNowMs / 1000) + BLUESKY_VIDEO_SERVICE_AUTH_TTL_SECONDS,
            lxm: BLUESKY_VIDEO_UPLOAD_LXM,
          }),
        );
        const videoCredentials = makeBlueskySessionLayer(serviceAuth.token, {
          did: input.credentials.externalAccountId,
          service: BLUESKY_VIDEO_SERVICE_URL,
        });
        const uploadRes = yield* runPrePublishDistilled(
          "bluesky",
          videoCredentials,
          uploadClient,
          uploadVideo({
            body: bytes,
            contentType: videoAsset.mimeType,
            did: input.credentials.externalAccountId,
            name: "clip.mp4",
          }).pipe(
            Effect.catchTag("AlreadyExists", (existing) =>
              Effect.succeed({
                blob: undefined,
                jobId: existing.jobId,
              }),
            ),
          ),
        );

        let blob = uploadRes.blob;
        if (blob === undefined && uploadRes.jobId.length > 0) {
          blob = yield* pollUntilReady<NonNullable<typeof uploadRes.blob>>({
            label: `Bluesky video job ${uploadRes.jobId}`,
            platform: "bluesky",
            poll: () =>
              runPrePublishDistilled(
                "bluesky",
                videoCredentials,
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
                    // Bluesky docs note a finished job can carry a usable blob even if state is
                    // JOB_STATE_FAILED (e.g., duplicate/already-processed upload).
                    if (statusRes.jobStatus.blob !== undefined) {
                      return Effect.succeed({
                        _tag: "done",
                        value: statusRes.jobStatus.blob,
                      });
                    }

                    if (statusRes.jobStatus.state === "JOB_STATE_FAILED") {
                      return Effect.fail(
                        new SocialAdapterError({
                          kind: "media_rejected",
                          platform: "bluesky",
                          reason: `Bluesky video processing failed for job ${uploadRes.jobId}`,
                        }),
                      );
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
      if (Array.isReadonlyArrayNonEmpty(imageAssets)) {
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
                credentials,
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

    const rootFacets = extractBlueskyFacets(input.text, mentions);

    const did = input.credentials.externalAccountId;
    const disableQuotes =
      input.targetOptions.platform === "bluesky" && input.targetOptions.disableQuotes === true;
    const rootRecord = {
      $type: POST_COLLECTION,
      createdAt,
      ...(embed !== undefined ? { embed } : {}),
      ...(rootFacets.length > 0 ? { facets: rootFacets } : {}),
      ...buildBlueskySelfLabelsField(input.targetOptions),
      langs,
      text: input.text,
    };
    const root = yield* createPost({
      creds: credentials,
      did,
      disableQuotes,
      httpClient: apiClient,
      record: rootRecord,
      replyRules: replyRulesOf(input.targetOptions),
    });

    const threadIds: string[] = [root.ref.uri];
    const warnings: string[] = [];
    let parentRef = root.ref;
    const threadStartedMs = yield* Clock.currentTimeMillis;

    for (const [index, part] of (input.threadParts ?? []).entries()) {
      const elapsedMs = (yield* Clock.currentTimeMillis) - threadStartedMs;
      if (elapsedMs > THREAD_BUDGET_MS) {
        warnings.push(
          `Root post published to Bluesky, but the server was too slow to take the thread from reply #${String(index + 2)} on`,
        );
        break;
      }

      const partFacets = extractBlueskyFacets(part, mentions);

      const partRecord = {
        $type: POST_COLLECTION,
        createdAt,
        ...(partFacets.length > 0 ? { facets: partFacets } : {}),
        langs,
        reply: { parent: parentRef, root: root.ref },
        text: part,
      };
      // The first post decides who may reply to the whole thread. Quotes are up to each post.
      const replyExit = yield* createPost({
        creds: credentials,
        did,
        disableQuotes,
        httpClient: apiClient,
        record: partRecord,
        replyRules: undefined,
      }).pipe(Effect.result);

      if (replyExit._tag === "Failure") {
        // Mid-thread retry safety: preserve root post success instead of double-posting root on retry.
        warnings.push(
          `Root post published to Bluesky, but thread reply #${String(index + 2)} failed: ${replyExit.failure.reason}`,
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

    const credentialsLayer = makeBlueskySessionLayer(credentials.accessToken, {
      did: credentials.externalAccountId,
      service: credentials.serviceUrl,
    });

    const record = yield* runDistilled(
      "bluesky",
      credentialsLayer,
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
