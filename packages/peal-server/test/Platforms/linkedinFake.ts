import type * as Schema from "effect/Schema";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";

// LinkedIn for one member who administers one company page, as its
// Marketing API references describe it: the authorization code exchanged
// with the client secret at the token endpoint (the profiles' app and the
// pages' app each their own), OpenID's userinfo, the member's roles, a
// page's entity; the Images, Videos (parts with ETags) and Documents
// uploads, processed before a post shows them; posts made with their URN
// in `x-restli-id`, listed by the `author` finder, partly updated and
// deleted; comments and their nested comments, paged by `start` and
// `count` (ten a page when `count` is left out); a share's and a ugcPost's
// statistics, asked in `shares` and `ugcPosts`; the page's followers. Every call names `Linkedin-Version`. Errors are
// LinkedIn's JSON, which repeats the status. Synthetic data only.

export interface FakeLinkedInPost {
  readonly urn: string;
  readonly body: Schema.MutableJsonObject;
  readonly createdAt: number;
}

export interface FakeLinkedInComment {
  readonly urn: string;
  readonly on: string;
  readonly actor: string;
  readonly text: string;
  readonly time: number;
  readonly parent: string | null;
}

const error = (status: number, code: string): Reply => ({
  status,
  body: { status, code, serviceErrorCode: 100, message: "synthetic message" },
});

export const fakeLinkedIn = (
  api: string,
  apps: {
    readonly profiles: { readonly id: string; readonly secret: string };
    readonly pages: { readonly id: string; readonly secret: string };
  },
  options: { readonly refreshTokens?: boolean; readonly locale?: "string" | "object" } = {},
) => {
  let issued = 0;
  let access = new Map<string, "profiles" | "pages">();
  let refresh = "";
  let nextPost = 7_000;
  let nextComment = 300;
  let nextAsset = 10;
  let videoPolls = 0;
  const codes = new Map<
    string,
    { readonly app: "profiles" | "pages"; readonly redirectUri: string }
  >();
  const posts: Array<FakeLinkedInPost> = [];
  const comments: Array<FakeLinkedInComment> = [];
  const assets = new Map<
    string,
    {
      kind: "image" | "video" | "document";
      bytes: number;
      parts: number;
      finalized: boolean;
      polls: number;
    }
  >();
  const uploads: Array<{
    readonly path: string;
    readonly size: number;
    readonly authorized: boolean;
  }> = [];
  const versions = new Set<string>();
  const commentPages: Array<{
    readonly on: string;
    readonly start: string | null;
    readonly count: string | null;
  }> = [];
  const page = "urn:li:organization:5511";
  const person = "urn:li:person:synthetic-member";

  const token = (app: "profiles" | "pages") => {
    issued += 1;
    const value = `synthetic-linkedin-access-${issued}`;
    access.set(value, app);
    const withRefresh = app === "pages" && options.refreshTokens === true;
    if (withRefresh) refresh = `synthetic-linkedin-refresh-${issued}`;
    return {
      access_token: value,
      expires_in: 5_184_000,
      scope:
        app === "profiles"
          ? "openid,profile,w_member_social"
          : "r_organization_social,rw_organization_admin,w_organization_social",
      ...(withRefresh ? { refresh_token: refresh, refresh_token_expires_in: 31_536_000 } : {}),
    };
  };
  const appOf = (request: Incoming) =>
    access.get((request.headers["authorization"] ?? "").replace(/^Bearer /u, ""));

  const tokenHandler: Handler = (request) => {
    const fields = new URLSearchParams(request.text);
    let app: "pages" | "profiles" | null = null;
    if (fields.get("client_id") === apps.pages.id) app = "pages";
    else if (fields.get("client_id") === apps.profiles.id) app = "profiles";
    const secret = app === null ? null : apps[app].secret;
    if (app === null || fields.get("client_secret") !== secret)
      return { status: 401, body: { error: "invalid_client" } };
    if (fields.get("grant_type") === "authorization_code") {
      const code = codes.get(fields.get("code") ?? "");
      codes.delete(fields.get("code") ?? "");
      if (code === undefined || code.app !== app || code.redirectUri !== fields.get("redirect_uri"))
        return { status: 400, body: { error: "invalid_request" } };
      return { status: 200, body: token(app) };
    }
    if (fields.get("grant_type") === "refresh_token") {
      if (refresh === "" || fields.get("refresh_token") !== refresh)
        return { status: 400, body: { error: "invalid_request" } };
      return { status: 200, body: token("pages") };
    }
    return { status: 400, body: { error: "unsupported_grant_type" } };
  };

  const decodedUrn = (part: string) => decodeURIComponent(part);

  const apiHandler: Handler = (request) => {
    const { method, path } = request;
    const upload = /^\/upload\/(.+)$/u.exec(path);
    if (method === "PUT" && upload !== null) {
      const id = upload[1] ?? "";
      const asset = assets.get(id.replace(/:part\d+$/u, ""));
      uploads.push({
        path,
        size: request.bytes.byteLength,
        authorized: request.headers["authorization"] !== undefined,
      });
      if (asset === undefined) return { status: 404 };
      asset.parts += 1;
      return { status: 201, headers: { etag: `"synthetic-etag-${asset.parts}"` } };
    }
    const app = appOf(request);
    if (app === undefined) return error(401, "EXPIRED_ACCESS_TOKEN");
    if (path === "/v2/userinfo") {
      // LinkedIn has answered the locale as a string and as an object: either reads.
      const locale = options.locale === "object" ? { country: "US", language: "en" } : "en_US";
      return {
        status: 200,
        body: {
          sub: "synthetic-member",
          name: "Synthetic Member",
          picture: "https://media.linkedin.test/p.png",
          locale,
        },
      };
    }
    if (request.headers["linkedin-version"] === undefined) return error(400, "VERSION_MISSING");
    // Rest.li 2.0 takes a key in a path with its parentheses escaped (`%28`, `%29`).
    if (path.includes("(") || path.includes(")")) return error(400, "ILLEGAL_ARGUMENT");
    versions.add(request.headers["linkedin-version"]);
    if (method === "GET" && path === "/rest/organizationAcls") {
      const start = Number(request.query.get("start") ?? "0");
      const all = [
        { organization: page, role: "ADMINISTRATOR", roleAssignee: person, state: "APPROVED" },
        {
          organization: "urn:li:organization:9900",
          role: "ANALYST",
          roleAssignee: person,
          state: "APPROVED",
        },
      ];
      return {
        status: 200,
        body: { elements: all.slice(start), paging: { start, count: 100, total: all.length } },
      };
    }
    if (method === "GET" && path === "/rest/organizations/5511") {
      // A field Peal does not read, in a shape the SDK's description does not give it: the read still goes through.
      return {
        status: 200,
        body: {
          id: 5511,
          localizedName: "Synthetic Company",
          vanityName: "synthetic-company",
          staffCountRange: { start: 11, end: 50 },
        },
      };
    }
    if (method === "GET" && path === "/rest/organizations") {
      return request.query.get("vanityName") === "synthetic-company"
        ? { status: 200, body: { elements: [{ id: 5511, localizedName: "Synthetic Company" }] } }
        : { status: 200, body: { elements: [] } };
    }
    const action = request.query.get("action");
    const kindOfPath = {
      "/rest/images": "image",
      "/rest/videos": "video",
      "/rest/documents": "document",
    } as const;
    if (method === "POST" && action === "initializeUpload" && path in kindOfPath) {
      const kind = kindOfPath[path as keyof typeof kindOfPath];
      nextAsset += 1;
      const urn = `urn:li:${kind}:D5${nextAsset}`;
      const body = request.json as { initializeUploadRequest: { fileSizeBytes?: number } };
      assets.set(urn, {
        kind,
        bytes: body.initializeUploadRequest.fileSizeBytes ?? 0,
        parts: 0,
        finalized: kind !== "video",
        polls: 0,
      });
      if (kind === "video") {
        const size = body.initializeUploadRequest.fileSizeBytes ?? 0;
        const partSize = 4 * 1024 * 1024;
        const instructions = [];
        for (let first = 0, index = 0; first < size; first += partSize, index += 1) {
          instructions.push({
            firstByte: first,
            lastByte: Math.min(first + partSize, size) - 1,
            uploadUrl: `${api}/upload/${urn}:part${index}`,
          });
        }
        return {
          status: 200,
          body: {
            value: {
              video: urn,
              uploadToken: "synthetic-upload-token",
              uploadInstructions: instructions.toReversed(),
            },
          },
        };
      }
      return {
        status: 200,
        body: {
          value: {
            [kind]: urn,
            uploadUrl: `${api}/upload/${urn}`,
            uploadUrlExpiresAt: 1_900_000_000_000,
          },
        },
      };
    }
    if (method === "POST" && path === "/rest/videos" && action === "finalizeUpload") {
      const body = request.json as {
        finalizeUploadRequest: { video: string; uploadedPartIds: Array<string> };
      };
      const asset = assets.get(body.finalizeUploadRequest.video);
      if (asset === undefined || body.finalizeUploadRequest.uploadedPartIds.length !== asset.parts)
        return error(400, "INVALID_PARTS");
      asset.finalized = true;
      return { status: 200, body: {} };
    }
    const processing = /^\/rest\/(videos|documents)\/(.+)$/u.exec(path);
    if (method === "GET" && processing !== null) {
      const asset = assets.get(decodedUrn(processing[2] ?? ""));
      if (asset === undefined) return error(404, "NOT_FOUND");
      asset.polls += 1;
      return {
        status: 200,
        body: { status: asset.polls > videoPolls ? "AVAILABLE" : "PROCESSING" },
      };
    }
    if (method === "POST" && path === "/rest/posts") {
      const body = request.json as Schema.MutableJsonObject;
      const author = body["author"];
      if (app === "pages" ? author !== page : author !== person) return error(403, "ACCESS_DENIED");
      nextPost += 1;
      const urn = `urn:li:share:${nextPost}`;
      posts.push({ urn, body, createdAt: Date.now() });
      return { status: 201, headers: { "x-restli-id": urn } };
    }
    if (method === "GET" && path === "/rest/posts" && request.query.get("q") === "author") {
      const listed = posts
        .filter((post) => post.body["author"] === request.query.get("author"))
        .toReversed()
        .map((post) => ({
          id: post.urn,
          commentary: post.body["commentary"],
          createdAt: post.createdAt,
          lifecycleState: "PUBLISHED",
        }));
      return { status: 200, body: { elements: listed, paging: { start: 0, count: 10 } } };
    }
    const one = /^\/rest\/posts\/(.+)$/u.exec(path);
    if (one !== null) {
      const urn = decodedUrn(one[1] ?? "");
      const found = posts.find((post) => post.urn === urn);
      if (method === "DELETE") {
        if (found === undefined) return error(404, "NOT_FOUND");
        posts.splice(posts.indexOf(found), 1);
        return { status: 204 };
      }
      if (method === "POST" && request.headers["x-restli-method"] === "PARTIAL_UPDATE") {
        if (found === undefined) return error(404, "NOT_FOUND");
        const patch = request.json as { patch: { $set: Schema.MutableJsonObject } };
        Object.assign(found.body, patch.patch.$set);
        return { status: 204 };
      }
    }
    const social = /^\/rest\/socialActions\/(.+)\/comments$/u.exec(path);
    if (social !== null) {
      const on = decodedUrn(social[1] ?? "");
      if (method === "POST") {
        const body = request.json as {
          actor: string;
          object: string;
          parentComment?: string;
          message: { text: string };
        };
        nextComment += 1;
        const thread = on.startsWith("urn:li:comment:") ? body.object : on;
        const comment: FakeLinkedInComment = {
          urn: `urn:li:comment:(${thread},${nextComment})`,
          on,
          actor: body.actor,
          text: body.message.text,
          time: Date.now(),
          parent: body.parentComment ?? null,
        };
        comments.push(comment);
        return {
          status: 201,
          headers: { "x-restli-id": String(nextComment) },
          body: { commentUrn: comment.urn },
        };
      }
      if (!posts.some((post) => post.urn === on) && !comments.some((comment) => comment.urn === on))
        return error(404, "NOT_FOUND");
      // A collection pages with `start` and `count`, ten a page when `count` is left out (LinkedIn's pagination guide).
      commentPages.push({
        on,
        start: request.query.get("start"),
        count: request.query.get("count"),
      });
      const start = Number(request.query.get("start") ?? "0");
      const count = Number(request.query.get("count") ?? "10");
      if (!Number.isInteger(start) || start < 0 || !Number.isInteger(count) || count < 1)
        return error(400, "ILLEGAL_ARGUMENT");
      const under = comments.filter((comment) => comment.on === on);
      return {
        status: 200,
        body: {
          elements: under.slice(start, start + count).map((comment) => ({
            actor: comment.actor,
            commentUrn: comment.urn,
            created: { time: comment.time },
            message: { text: comment.text },
            ...(comment.parent === null ? {} : { parentComment: comment.parent }),
            commentsSummary: {
              aggregatedTotalComments: comments.filter((each) => each.on === comment.urn).length,
            },
          })),
          paging: { start, count, total: under.length },
        },
      };
    }
    if (method === "GET" && path === "/rest/organizationalEntityShareStatistics") {
      // The page's finder, its posts as Rest.li 2.0 lists of URNs: shares in `shares`
      // (`shares=List(urn%3Ali%3Ashare%3A1)`), ugcPosts in `ugcPosts`, as the share statistics page lists them.
      const urnsIn = (name: string, kind: string) => {
        const given = request.query.get(name);
        if (given === null) return [];
        const urns = /^List\((?<urns>[^()]*)\)$/u.exec(given)?.groups?.["urns"]?.split(",");
        return urns !== undefined && urns.every((urn) => urn.startsWith(`urn:li:${kind}:`))
          ? urns
          : null;
      };
      const shares = urnsIn("shares", "share");
      const ugcPosts = urnsIn("ugcPosts", "ugcPost");
      if (
        request.query.get("q") !== "organizationalEntity" ||
        request.query.get("organizationalEntity") !== page ||
        shares === null ||
        ugcPosts === null ||
        shares.length + ugcPosts.length === 0
      ) {
        return error(400, "ILLEGAL_ARGUMENT");
      }
      // Only the page's own posts are answered: "shares that are not returned can be assumed to have counts of 0".
      const listed = [...shares, ...ugcPosts].filter((urn) =>
        posts.some((post) => post.urn === urn),
      );
      return {
        status: 200,
        body: {
          elements: listed.map((urn) =>
            urn.startsWith("urn:li:share:")
              ? {
                  share: urn,
                  organizationalEntity: page,
                  totalShareStatistics: {
                    clickCount: 4,
                    commentCount: 2,
                    impressionCount: 300,
                    likeCount: 9,
                    shareCount: 1,
                    uniqueImpressionsCount: 250,
                    engagement: 0.05,
                  },
                }
              : {
                  ugcPost: urn,
                  organizationalEntity: page,
                  totalShareStatistics: {
                    clickCount: 2,
                    commentCount: 1,
                    impressionCount: 120,
                    likeCount: 5,
                    shareCount: 0,
                    uniqueImpressionsCount: 100,
                  },
                },
          ),
        },
      };
    }
    if (method === "GET" && path === `/rest/networkSizes/${encodeURIComponent(page)}`)
      return { status: 200, body: { firstDegreeSize: 1234 } };
    return error(404, "NOT_FOUND");
  };

  return {
    apiHandler,
    tokenHandler,
    page,
    /** Approves the sign-in at `url` (LinkedIn's page): the code and state the browser comes back with. */
    approve: (url: string) => {
      const at = new URL(url);
      const app = at.searchParams.get("client_id") === apps.pages.id ? "pages" : "profiles";
      const code = `synthetic-linkedin-code-${codes.size + 1}-${app}`;
      codes.set(code, { app, redirectUri: at.searchParams.get("redirect_uri") ?? "" });
      return {
        code,
        state: at.searchParams.get("state") ?? "",
        scope: at.searchParams.get("scope") ?? "",
      };
    },
    expire: () => {
      access = new Map();
    },
    commentFrom: (on: string, actor: string, text: string) => {
      nextComment += 1;
      const comment: FakeLinkedInComment = {
        urn: `urn:li:comment:(urn:li:activity:${on.split(":").at(-1)},${nextComment})`,
        on,
        actor,
        text,
        time: Date.now(),
        parent: null,
      };
      comments.push(comment);
      return comment;
    },
    /** A page's post made as a ugcPost (LinkedIn's older API, or a post made on LinkedIn itself): its URN. */
    ugcPostBy: (author: string, text: string) => {
      nextPost += 1;
      const urn = `urn:li:ugcPost:${nextPost}`;
      posts.push({ urn, body: { author, commentary: text }, createdAt: Date.now() });
      return urn;
    },
    processFor: (polls: number) => {
      videoPolls = polls;
    },
    posts: () => posts,
    comments: () => comments,
    assets: () => assets,
    uploads: () => uploads,
    versions: () => versions,
    /** The comment lists asked, with the `start` and `count` each named (null when left out). */
    commentPages: () => commentPages,
  };
};
