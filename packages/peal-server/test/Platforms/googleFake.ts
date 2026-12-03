import { createHash } from "node:crypto";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";

// Stand-ins for Google's sign-in (oauth2.googleapis.com), the YouTube Data
// API (youtube.googleapis.com, and www.googleapis.com for the uploads), the
// Business Profile APIs and the Google Ads API, speaking the shapes their
// references document, behind the adapters' own port (`fakeHttp`).
// Synthetic data only: no real token has these shapes.

export const googleOrigins = {
  oauth: "https://oauth2.googleapis.com",
  youtube: "https://youtube.googleapis.com",
  uploads: "https://www.googleapis.com",
  business: "https://mybusiness.googleapis.com",
  accounts: "https://mybusinessaccountmanagement.googleapis.com",
  information: "https://mybusinessbusinessinformation.googleapis.com",
  performance: "https://businessprofileperformance.googleapis.com",
  ads: "https://googleads.googleapis.com",
} as const;

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Google's error envelope, as its APIs answer a refusal. */
export const googleError = (
  code: number,
  status: string,
  reason?: string,
  details?: ReadonlyArray<unknown>,
): Reply => ({
  status: code,
  body: {
    error: {
      code,
      message: "synthetic message that quotes nothing",
      status,
      ...(reason === undefined
        ? {}
        : { errors: [{ reason, domain: "youtube.api", message: "synthetic" }] }),
      ...(details === undefined ? {} : { details }),
    },
  },
});

const unauthenticated = googleError(401, "UNAUTHENTICATED", "authError");

/**
 * Google's OAuth server for one Google user (`sub`): `approve` plays the
 * consent page (scopes withheld on request), the token endpoint trades
 * codes (checking the PKCE verifier) and refresh tokens, `revoke` ends
 * the grant. Access tokens it issued are what the API fakes accept.
 */
export const fakeGoogleOAuth = (
  options: { readonly subject?: string; readonly accessSeconds?: number } = {},
) => {
  const codes = new Map<string, { readonly challenge: string; readonly scopes: string }>();
  const refreshTokens = new Set<string>();
  const accessTokens = new Set<string>();
  const revoked: Array<string> = [];
  let issued = 0;
  let withhold: ReadonlyArray<string> = [];
  const tokenRequests: Array<string> = [];
  const issue = (scopes: string, refresh: boolean) => {
    issued += 1;
    const access = `synthetic-google-access-${issued}`;
    accessTokens.add(access);
    const refreshToken = refresh ? `synthetic-google-refresh-${issued}` : undefined;
    if (refreshToken !== undefined) refreshTokens.add(refreshToken);
    return {
      access_token: access,
      expires_in: options.accessSeconds ?? 3599,
      scope: scopes,
      token_type: "Bearer",
      ...(refreshToken === undefined ? {} : { refresh_token: refreshToken }),
      id_token: `${base64url({ alg: "none" })}.${base64url({ sub: options.subject ?? "synthetic-google-user-1", aud: "synthetic" })}.synthetic`,
    };
  };
  const handler: Handler = (request) => {
    const fields = new URLSearchParams(request.text);
    if (request.path === "/token") {
      tokenRequests.push(fields.get("grant_type") ?? "");
      if (fields.get("client_secret") !== "synthetic-google-client-secret")
        return { status: 401, body: { error: "invalid_client" } };
      if (fields.get("grant_type") === "authorization_code") {
        const code = codes.get(fields.get("code") ?? "");
        const verifier = fields.get("code_verifier") ?? "";
        if (
          code === undefined ||
          createHash("sha256").update(verifier).digest("base64url") !== code.challenge
        ) {
          return { status: 400, body: { error: "invalid_grant" } };
        }
        codes.delete(fields.get("code") ?? "");
        return { status: 200, body: issue(code.scopes, true) };
      }
      const refresh = fields.get("refresh_token") ?? "";
      if (!refreshTokens.has(refresh)) return { status: 400, body: { error: "invalid_grant" } };
      const { refresh_token: _, ...answer } = issue("", false);
      return { status: 200, body: { ...answer, scope: undefined } };
    }
    if (request.path === "/revoke") {
      const token = fields.get("token") ?? "";
      revoked.push(token);
      refreshTokens.delete(token);
      return { status: 200, body: {} };
    }
    return { status: 404, body: { error: "not_found" } };
  };
  return {
    handler,
    /** Plays the consent page: a code for the state, the scopes asked less those withheld. */
    approve: (url: string) => {
      const params = new URL(url).searchParams;
      const code = `synthetic-code-${codes.size + 1}`;
      const scopes = (params.get("scope") ?? "")
        .split(" ")
        .filter((scope) => !withhold.includes(scope))
        .join(" ");
      codes.set(code, { challenge: params.get("code_challenge") ?? "", scopes });
      return { code, state: params.get("state") ?? "" };
    },
    withhold: (scopes: ReadonlyArray<string>) => {
      withhold = scopes;
    },
    /** Whether an access token is one it issued and still honours. */
    accepts: (authorization: string | undefined) =>
      accessTokens.has((authorization ?? "").replace(/^Bearer /u, "")),
    /** Ends every access token it issued: the next calls are refused. */
    expireAccessTokens: () => accessTokens.clear(),
    revokeAll: () => refreshTokens.clear(),
    revoked: () => [...revoked],
    tokenRequests: () => [...tokenRequests],
  };
};

export type FakeGoogleOAuth = ReturnType<typeof fakeGoogleOAuth>;

interface Upload {
  readonly id: string;
  readonly size: number;
  readonly metadata: unknown;
  readonly query: URLSearchParams;
  received: Array<Uint8Array>;
  videoId: string | null;
  /** What the server answers once it no longer keeps the session. */
  expired: 404 | 410 | null;
}

interface FakeComment {
  readonly id: string;
  readonly videoId: string;
  readonly parentId: string | null;
  readonly authorChannelId: string;
  readonly authorDisplayName: string;
  readonly text: string;
  readonly publishedAt: string;
  /** What the channel's owner set (`comments.setModerationStatus`); published unless set. */
  moderationStatus?: string;
}

const lengthOf = (chunks: ReadonlyArray<Uint8Array>) =>
  chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);

/**
 * YouTube for one channel (`UCsynthetic`): the channel, resumable uploads
 * (a session per `uploadType=resumable` POST, parts by `Content-Range`,
 * 308 with `Range` until whole, then the video), videos' status and
 * statistics, thumbnails, comment threads and replies, playlists and
 * categories. `privacy` forces what YouTube makes of each upload.
 */
export const fakeYouTube = (
  oauth: FakeGoogleOAuth,
  options: { readonly forcePrivate?: boolean } = {},
) => {
  const channelId = "UCsynthetic";
  const uploads = new Map<string, Upload>();
  const videos = new Map<
    string,
    { id: string; privacy: string; status: string; title: string; thumbnail: boolean }
  >();
  const comments: Array<FakeComment> = [];
  const thumbnails: Array<string> = [];
  const requests: Array<string> = [];
  let commentsDisabled = false;
  let quotaSpent = false;
  // The origin a new session's address is on: Google's own unless a test moves it.
  let sessionOrigin = "https://www.googleapis.com";
  let next = 0;
  const newId = (prefix: string) => {
    next += 1;
    return `${prefix}${next}`;
  };
  const authorized = (request: Incoming) => oauth.accepts(request.headers["authorization"]);
  const videoJson = (id: string) => {
    const video = videos.get(id);
    return video === undefined
      ? undefined
      : {
          kind: "youtube#video",
          id,
          status: { uploadStatus: video.status, privacyStatus: video.privacy },
        };
  };
  const commentJson = (comment: FakeComment) => ({
    kind: "youtube#comment",
    id: comment.id,
    snippet: {
      videoId: comment.videoId,
      textDisplay: comment.text,
      textOriginal: comment.text,
      authorDisplayName: comment.authorDisplayName,
      authorChannelId: { value: comment.authorChannelId },
      publishedAt: comment.publishedAt,
      ...(comment.parentId === null ? {} : { parentId: comment.parentId }),
    },
  });
  const repliesOf = (id: string) => comments.filter((comment) => comment.parentId === id);

  /** The upload's state after a part, or a question: 308 with its `Range` while short, the video once whole. */
  const standing = (upload: Upload): Reply => {
    if (upload.videoId !== null) return { status: 200, body: videoJson(upload.videoId) };
    const received = lengthOf(upload.received);
    if (received < upload.size)
      return { status: 308, headers: received === 0 ? {} : { range: `bytes=0-${received - 1}` } };
    const id = newId("vid");
    const metadata = upload.metadata as {
      snippet?: { title?: string };
      status?: { privacyStatus?: string };
    };
    videos.set(id, {
      id,
      privacy:
        options.forcePrivate === true ? "private" : (metadata.status?.privacyStatus ?? "public"),
      status: "uploaded",
      title: metadata.snippet?.title ?? "",
      thumbnail: false,
    });
    upload.videoId = id;
    return { status: 201, body: videoJson(id) };
  };

  const youtube: Handler = (request) => {
    requests.push(`${request.method} ${request.path}`);
    if (!authorized(request)) return unauthenticated;
    if (quotaSpent) return googleError(403, "PERMISSION_DENIED", "quotaExceeded");
    const query = request.query;
    if (request.path === "/youtube/v3/channels") {
      const parts = query.getAll("part").join(",");
      return {
        status: 200,
        body: {
          kind: "youtube#channelListResponse",
          items: [
            {
              kind: "youtube#channel",
              id: channelId,
              ...(parts.includes("snippet")
                ? {
                    snippet: {
                      title: "Synthetic channel",
                      customUrl: "@synthetic",
                      thumbnails: { default: { url: "https://yt.example/avatar.png" } },
                    },
                  }
                : {}),
              ...(parts.includes("statistics")
                ? {
                    statistics: {
                      subscriberCount: "1200",
                      videoCount: "12",
                      viewCount: "99999",
                      hiddenSubscriberCount: false,
                    },
                  }
                : {}),
            },
          ],
        },
      };
    }
    if (request.path === "/youtube/v3/videos") {
      const ids = query.getAll("id").flatMap((each) => each.split(","));
      const parts = query.getAll("part").join(",");
      return {
        status: 200,
        body: {
          kind: "youtube#videoListResponse",
          items: ids.flatMap((id) => {
            const video = videos.get(id);
            if (video === undefined) return [];
            // Processing ends at the first read.
            video.status = "processed";
            return [
              parts.includes("statistics")
                ? {
                    kind: "youtube#video",
                    id,
                    statistics: { viewCount: "321", likeCount: "12", commentCount: "3" },
                  }
                : videoJson(id),
            ];
          }),
        },
      };
    }
    if (request.path === "/youtube/v3/commentThreads" && request.method === "POST") {
      const body = request.json as {
        snippet: { videoId: string; topLevelComment: { snippet: { textOriginal: string } } };
      };
      const id = newId("Ugx");
      const comment: FakeComment = {
        id,
        videoId: body.snippet.videoId,
        parentId: null,
        authorChannelId: channelId,
        authorDisplayName: "@synthetic",
        text: body.snippet.topLevelComment.snippet.textOriginal,
        publishedAt: new Date().toISOString(),
      };
      comments.unshift(comment);
      return {
        status: 200,
        body: {
          kind: "youtube#commentThread",
          id,
          snippet: { videoId: comment.videoId, topLevelComment: commentJson(comment) },
        },
      };
    }
    if (request.path === "/youtube/v3/commentThreads") {
      if (commentsDisabled) return googleError(403, "PERMISSION_DENIED", "commentsDisabled");
      const videoId = query.get("videoId") ?? "";
      if (!videos.has(videoId) && !comments.some((comment) => comment.videoId === videoId)) {
        return googleError(404, "NOT_FOUND", "videoNotFound");
      }
      const tops = comments.filter(
        (comment) => comment.videoId === videoId && comment.parentId === null,
      );
      const size = Number(query.get("maxResults") ?? "20");
      const from = Number(query.get("pageToken") ?? "0");
      const page = tops.slice(from, from + size);
      return {
        status: 200,
        body: {
          kind: "youtube#commentThreadListResponse",
          items: page.map((top) => ({
            kind: "youtube#commentThread",
            id: top.id,
            snippet: {
              videoId,
              topLevelComment: commentJson(top),
              totalReplyCount: repliesOf(top.id).length,
            },
            // A thread comes with one of its replies at most here: the rest are read with comments.list.
            ...(query.getAll("part").join(",").includes("replies") && repliesOf(top.id).length > 0
              ? { replies: { comments: repliesOf(top.id).slice(0, 1).map(commentJson) } }
              : {}),
          })),
          ...(from + size < tops.length ? { nextPageToken: String(from + size) } : {}),
        },
      };
    }
    if (request.path === "/youtube/v3/comments/setModerationStatus" && request.method === "POST") {
      // The channel's owner only; the ids and the status in the query; 204.
      const status = query.get("moderationStatus") ?? "";
      if (!["heldForReview", "published", "rejected"].includes(status))
        return googleError(400, "INVALID_ARGUMENT", "processingFailure");
      const ids = query.getAll("id").flatMap((each) => each.split(","));
      const found = comments.filter((comment) => ids.includes(comment.id));
      if (found.length === 0) return googleError(404, "NOT_FOUND", "commentNotFound");
      for (const comment of found) comment.moderationStatus = status;
      return { status: 204, text: "" };
    }
    if (request.path === "/youtube/v3/comments" && request.method === "DELETE") {
      const id = query.get("id") ?? "";
      const index = comments.findIndex((comment) => comment.id === id);
      if (index === -1) return googleError(404, "NOT_FOUND", "commentNotFound");
      if (comments[index]!.authorChannelId !== channelId)
        return googleError(403, "PERMISSION_DENIED", "forbidden");
      comments.splice(index, 1);
      return { status: 204, text: "" };
    }
    if (request.path === "/youtube/v3/comments" && request.method === "POST") {
      const body = request.json as { snippet: { parentId: string; textOriginal: string } };
      const parent = comments.find((comment) => comment.id === body.snippet.parentId);
      if (parent === undefined) return googleError(404, "NOT_FOUND", "parentCommentNotFound");
      const comment: FakeComment = {
        id: `${parent.id}.${newId("r")}`,
        videoId: parent.videoId,
        parentId: parent.id,
        authorChannelId: channelId,
        authorDisplayName: "@synthetic",
        text: body.snippet.textOriginal,
        publishedAt: new Date().toISOString(),
      };
      comments.push(comment);
      return { status: 200, body: commentJson(comment) };
    }
    if (request.path === "/youtube/v3/comments") {
      const replies = repliesOf(query.get("parentId") ?? "");
      return {
        status: 200,
        body: { kind: "youtube#commentListResponse", items: replies.map(commentJson) },
      };
    }
    if (request.path === "/youtube/v3/playlists") {
      return {
        status: 200,
        body: {
          kind: "youtube#playlistListResponse",
          items: [
            {
              kind: "youtube#playlist",
              id: "PLsynthetic",
              snippet: { title: "Synthetic list" },
              status: { privacyStatus: "public" },
            },
          ],
          nextPageToken: "synthetic-next",
        },
      };
    }
    if (request.path === "/youtube/v3/videoCategories") {
      return {
        status: 200,
        body: {
          kind: "youtube#videoCategoryListResponse",
          items: [
            {
              kind: "youtube#videoCategory",
              id: "22",
              snippet: { title: "People & Blogs", assignable: true },
            },
            {
              kind: "youtube#videoCategory",
              id: "18",
              snippet: { title: "Short Movies", assignable: false },
            },
          ],
        },
      };
    }
    return googleError(404, "NOT_FOUND", "notFound");
  };

  const upload: Handler = (request) => {
    requests.push(`${request.method} ${request.path}`);
    if (!authorized(request)) return unauthenticated;
    if (request.path === "/upload/youtube/v3/videos" && request.method === "POST") {
      if (quotaSpent) return googleError(403, "PERMISSION_DENIED", "quotaExceeded");
      // A session is opened with its metadata, the parts it sets, and the file it waits for.
      const size = Number(request.headers["x-upload-content-length"]);
      if (
        request.query.get("uploadType") !== "resumable" ||
        request.query.getAll("part").length === 0
      ) {
        return googleError(400, "INVALID_ARGUMENT", "invalidUploadType");
      }
      if (
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        (request.headers["x-upload-content-type"] ?? "") === ""
      ) {
        return googleError(400, "INVALID_ARGUMENT", "missingUploadHeaders");
      }
      const id = newId("session");
      uploads.set(id, {
        id,
        size,
        metadata: request.json,
        query: request.query,
        received: [],
        videoId: null,
        expired: null,
      });
      return {
        status: 200,
        headers: {
          location: `${sessionOrigin}/upload/youtube/v3/videos?uploadType=resumable&upload_id=${id}`,
        },
      };
    }
    if (request.path === "/upload/youtube/v3/videos" && request.method === "PUT") {
      const found = uploads.get(request.query.get("upload_id") ?? "");
      if (found === undefined)
        return { status: 404, body: { error: { code: 404, status: "NOT_FOUND" } } };
      if (found.expired !== null)
        return {
          status: found.expired,
          body: {
            error: { code: found.expired, status: found.expired === 404 ? "NOT_FOUND" : "GONE" },
          },
        };
      // A part names its bytes and the file's size; a question names the size alone, with no body.
      const contentRange = request.headers["content-range"] ?? "";
      const range = /^bytes (?<from>\d+)-(?<to>\d+)\/(?<size>\d+)$/u.exec(contentRange)?.groups;
      const question = contentRange === `bytes */${found.size}` && request.bytes.byteLength === 0;
      const part =
        range !== undefined &&
        Number(range["size"]) === found.size &&
        Number(range["to"]) - Number(range["from"]) + 1 === request.bytes.byteLength;
      if (!question && !part) return googleError(400, "INVALID_ARGUMENT", "invalidContentRange");
      if (range !== undefined && Number(range["from"]) === lengthOf(found.received))
        found.received.push(request.bytes);
      return standing(found);
    }
    if (request.path === "/upload/youtube/v3/thumbnails/set" && request.method === "POST") {
      // The image is the whole body, in its own type.
      if (
        request.query.get("uploadType") !== "media" ||
        !(request.headers["content-type"] ?? "").startsWith("image/") ||
        request.bytes.byteLength === 0
      ) {
        return googleError(400, "INVALID_ARGUMENT", "mediaBodyRequired");
      }
      const video = videos.get(request.query.get("videoId") ?? "");
      if (video === undefined) return googleError(404, "NOT_FOUND", "videoNotFound");
      video.thumbnail = true;
      thumbnails.push(video.id);
      return { status: 200, body: { kind: "youtube#thumbnailSetResponse", items: [] } };
    }
    return googleError(404, "NOT_FOUND", "notFound");
  };

  return {
    channelId,
    youtube,
    upload,
    videos: () => [...videos.values()],
    uploads: () => [...uploads.values()],
    thumbnails: () => [...thumbnails],
    comments: () => [...comments],
    requests: () => [...requests],
    /** A comment by someone else under a video, with `replies` replies by others. */
    plantComment: (videoId: string, text: string, replies = 0) => {
      const top: FakeComment = {
        id: newId("Ugy"),
        videoId,
        parentId: null,
        authorChannelId: "UCsomeone",
        authorDisplayName: "@someone",
        text,
        publishedAt: new Date(Date.now() - 60_000).toISOString(),
      };
      comments.push(top);
      for (let index = 0; index < replies; index += 1) {
        comments.push({
          ...top,
          id: `${top.id}.${newId("r")}`,
          parentId: top.id,
          text: `${text} reply ${index}`,
          authorDisplayName: "Someone Else",
        });
      }
      return top.id;
    },
    disableComments: () => {
      commentsDisabled = true;
    },
    spendQuota: () => {
      quotaSpent = true;
    },
    /** Every session opened so far is gone: a part or a question is answered `status`, as the upload server does past a week. */
    expireSessions: (status: 404 | 410) => {
      // A session opened from now on is a new one, kept.
      for (const upload of uploads.values()) upload.expired = status;
    },
    /** New sessions' addresses are on `origin`, as an answer rewritten on the way would be. */
    moveSessionsTo: (origin: string) => {
      sessionOrigin = origin;
    },
  };
};
