import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Content } from "peal-domain-blogs/Article/Content";
import { hashnodeSlugOf } from "peal-domain-blogs/Article/SiteRules";
import { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import type { Live, Unknown } from "peal-domain-blogs/Send/Call";
import { MediaRejected } from "peal-domain-blogs/Send/MediaRejected.rejection";
import { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import { RateLimited } from "peal-domain-blogs/Send/RateLimited.rejection";
import { refusalCodes } from "peal-domain-blogs/Send/Retries";
import { TokenExpired } from "peal-domain-blogs/Send/TokenExpired.rejection";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { articleMarkdown } from "../../Blogs/ArticleMarkdown.ts";
import type {
  Granted,
  Refusal,
  SiteAdapter,
  SiteCall,
  SiteChange,
} from "../../Blogs/SiteAdapters.ts";
import {
  asFind,
  inWindow,
  type Search,
  searched,
  settledBy,
  siteFilesOf,
  unreached,
  urlsOf,
  webAddress,
} from "../../Blogs/SiteExchange.ts";
import type { SiteFile } from "../../Blogs/SiteFiles.ts";
import type { Reached, SiteAccountAdapter } from "../Adapter.ts";
import { bodyAs, json, unanswered } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { type NoAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// Hashnode, through its GraphQL API: the member's personal access token,
// and the publication to publish to (named by its address, or the
// member's only one). Hashnode answers 200 to an operation it refused:
// the refusal is in `errors`, by `extensions.code` (UNAUTHENTICATED,
// FORBIDDEN, NOT_FOUND, BAD_USER_INPUT, INTERNAL_SERVER_ERROR); its API
// answers only for a publication on its Pro plan, refused FORBIDDEN.
// Each file goes to the address `createImageUploadURL` gives, then is
// confirmed; the post is made with one `publishPost` (`createDraft` for a
// draft), the step that makes it. Hashnode cannot publish at a time
// itself. It keeps no idempotency key: a post whose answer was lost is
// looked for among the publication's latest posts (or drafts), by its
// title and Markdown, adopted only when exactly one matches, never made
// again. Hashnode may answer a read from a cache for some 25 seconds: a
// search sooner waits. `updatePost` (`updateDraft`) sends it again,
// `removePost` (`deleteDraft`) takes it off.
//
// From the old server's `publishing/infrastructure/platforms/hashnode/`
// and `channels/infrastructure/platforms/hashnode/hashnode-key-verifier.ts`.

/** Where Hashnode's API is (`HASHNODE_API_URL`), and how long its reads may come from a cache. */
export interface HashnodeSettings {
  readonly api: string;
  readonly readCacheLife?: Duration.Duration;
}

export const defaultHashnodeApi = "https://gql-beta.hashnode.com/";

// Hashnode takes images of 8 MB at most, and no SVG.
const maxImageBytes = 8 * 1024 * 1024;
const searchPosts = 20;
const searchDrafts = 50;
// A draft's id, kept apart from a post's: they are changed and removed by mutations of their own.
const draftPrefix = "draft:";
// The roles of a team's publication that publish: a contributor submits drafts for review only.
const publishingRoles: ReadonlySet<string> = new Set(["OWNER", "EDITOR"]);
const maxMemberPages = 20;
// The codes Hashnode refuses an operation with, documented: any other on the commit may follow a post made.
const commitRefusals: ReadonlySet<string> = new Set([
  "bad_user_input",
  "forbidden",
  "not_found",
  refusalCodes.sitePlanRequired,
]);

interface Operation {
  readonly name: string;
  readonly query: string;
}

const op = (name: string, query: string): Operation => ({ name, query });
const imageUpload = op(
  "PealImageUpload",
  "mutation PealImageUpload($input: CreateImageUploadInput!) { createImageUploadURL(input: $input) { presignedPut { url cdnUrl key } } }",
);
const confirmImage = op(
  "PealConfirmImage",
  "mutation PealConfirmImage($input: ConfirmImageUploadInput!) { confirmImageUpload(input: $input) { ok cdnUrl } }",
);
const publishPost = op(
  "PealPublishPost",
  "mutation PealPublishPost($input: PublishPostInput!) { publishPost(input: $input) { post { id url } } }",
);
const createDraft = op(
  "PealCreateDraft",
  "mutation PealCreateDraft($input: CreateDraftInput!) { createDraft(input: $input) { draft { id } } }",
);
const updatePost = op(
  "PealUpdatePost",
  "mutation PealUpdatePost($input: UpdatePostInput!) { updatePost(input: $input) { post { id } } }",
);
const updateDraft = op(
  "PealUpdateDraft",
  "mutation PealUpdateDraft($input: UpdateDraftInput!) { updateDraft(input: $input) { draft { id } } }",
);
const removePost = op(
  "PealRemovePost",
  "mutation PealRemovePost($input: RemovePostInput!) { removePost(input: $input) { post { id } } }",
);
const deleteDraft = op(
  "PealDeleteDraft",
  "mutation PealDeleteDraft($input: DeleteDraftInput!) { deleteDraft(input: $input) { draft { id } } }",
);
const recentPosts = op(
  "PealRecentPosts",
  `query PealRecentPosts($id: ObjectId!) { publication(id: $id) { posts(first: ${searchPosts}) { edges { node { id title url publishedAt content { markdown } } } } } }`,
);
const recentDrafts = op(
  "PealDrafts",
  `query PealDrafts($id: ObjectId!) { publication(id: $id) { drafts(first: ${searchDrafts}) { edges { node { id title updatedAt content { markdown } } } } } }`,
);
const member = op(
  "PealMember",
  "query PealMember { me { id username name profilePicture publications(first: 50) { edges { node { id title url } } } } }",
);
const publicationAt = op(
  "PealPublication",
  "query PealPublication($host: String!, $after: String) { publication(host: $host) { id title url author { id } members(first: 100, after: $after) { edges { node { role user { id } } } pageInfo { hasNextPage endCursor } } } }",
);

const Upload = Schema.Struct({
  createImageUploadURL: Schema.Struct({
    presignedPut: Schema.Struct({ url: Schema.String, cdnUrl: Schema.String, key: Schema.String }),
  }),
});
const Confirmed = Schema.Struct({
  confirmImageUpload: Schema.Struct({
    ok: Schema.Boolean,
    cdnUrl: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  }),
});
const Published = Schema.Struct({
  publishPost: Schema.Struct({
    post: Schema.Struct({ id: Schema.String, url: Schema.optionalKey(Schema.String) }),
  }),
});
const Drafted = Schema.Struct({
  createDraft: Schema.Struct({ draft: Schema.Struct({ id: Schema.String }) }),
});
const FoundPost = Schema.Struct({
  id: Schema.String,
  title: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  url: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  publishedAt: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  updatedAt: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  content: Schema.Struct({ markdown: Schema.String }).pipe(Schema.NullOr, Schema.optionalKey),
});
type FoundPost = typeof FoundPost.Type;
const Edges = Schema.Struct({ edges: Schema.Array(Schema.Struct({ node: FoundPost })) });
const Posts = Schema.Struct({ publication: Schema.NullOr(Schema.Struct({ posts: Edges })) });
const Drafts = Schema.Struct({ publication: Schema.NullOr(Schema.Struct({ drafts: Edges })) });
const Publication = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  url: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});
const Member = Schema.Struct({
  me: Schema.Struct({
    id: Schema.String,
    username: Schema.String,
    name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    profilePicture: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    publications: Schema.Struct({ edges: Schema.Array(Schema.Struct({ node: Publication })) }),
  }),
});
const FoundPublication = Schema.Struct({
  publication: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      url: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
      author: Schema.Struct({ id: Schema.String }),
      members: Schema.Struct({
        edges: Schema.Array(
          Schema.Struct({
            node: Schema.Struct({
              role: Schema.String,
              user: Schema.Struct({ id: Schema.String }),
            }),
          }),
        ),
        pageInfo: Schema.Struct({
          hasNextPage: Schema.Boolean,
          endCursor: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
        }),
      }),
    }),
  ),
});
const Envelope = Schema.Struct({
  data: Schema.Unknown.pipe(Schema.NullOr, Schema.optionalKey),
  errors: Schema.Struct({
    message: Schema.optionalKey(Schema.String),
    extensions: Schema.optionalKey(Schema.Struct({ code: Schema.optionalKey(Schema.String) })),
  }).pipe(Schema.Array, Schema.optionalKey),
});

/** How an operation went: its data, Hashnode's refusal by its codes, or no answer Peal can read. */
type Answered<A> =
  | { readonly _tag: "Data"; readonly data: A }
  | {
      readonly _tag: "Refused";
      readonly codes: ReadonlyArray<string>;
      readonly planRequired: boolean;
    }
  | { readonly _tag: "RateLimited" }
  | { readonly _tag: "Unreadable"; readonly status: number };

// Whether Hashnode refused for want of its Pro plan: its FORBIDDEN, whose message names the plan. Read, never kept.
const isPlanRefusal = (error: {
  readonly message?: string;
  readonly extensions?: { readonly code?: string };
}) => error.extensions?.code === "FORBIDDEN" && /\bpro\b/iu.test(error.message ?? "");

const hostOf = (written: string) => {
  const trimmed = written.trim();
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`);
  return url === null ? "" : url.host.toLowerCase();
};

/** One named operation with the member's token, at `api`. */
const operate =
  (http: PlatformHttp["Service"], api: string) =>
  <A>(
    token: string,
    sent: Operation,
    variables: Readonly<Record<string, Schema.Json | undefined>>,
    schema: Schema.Codec<A, unknown>,
  ): Effect.Effect<Answered<A>, NoAnswer> =>
    http
      .send({
        url: new URL(api),
        method: "POST",
        headers: { ...json({}).headers, authorization: token },
        body: json({ operationName: sent.name, query: sent.query, variables }).body,
      })
      .pipe(
        Effect.map((answer): Answered<A> => {
          if (answer.status === 429) return { _tag: "RateLimited" };
          const envelope = bodyAs(Envelope)(answer);
          if (Option.isNone(envelope)) return { _tag: "Unreadable", status: answer.status };
          const errors = envelope.value.errors ?? [];
          if (errors.length > 0) {
            return {
              _tag: "Refused",
              codes: errors.map((error) => error.extensions?.code ?? ""),
              planRequired: errors.some(isPlanRefusal),
            };
          }
          return Option.match(Schema.decodeUnknownOption(schema)(envelope.value.data), {
            onNone: (): Answered<A> => ({ _tag: "Unreadable", status: answer.status }),
            onSome: (data): Answered<A> => ({ _tag: "Data", data }),
          });
        }),
      );

/** The Hashnode publication a token publishes to. */
export const hashnodeAccount = (settings: HashnodeSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const ask = operate(http, settings.api);

    /** Hashnode's refusal at connection: the token, the plan, the publication, or Hashnode down. */
    const asked = <A>(answered: Answered<A>) =>
      Match.valueTags(answered, {
        Data: (data) => Effect.succeed(data.data),
        Refused: (refused) => {
          let refusal: SignInRefused | Unavailable = Unavailable.make({ code: "refused" });
          if (refused.codes.includes("UNAUTHENTICATED")) {
            refusal = SignInRefused.make({ reason: "credentialsRefused" });
          } else if (refused.planRequired) {
            refusal = SignInRefused.make({ reason: "planRequired" });
          } else if (refused.codes.includes("NOT_FOUND")) {
            refusal = SignInRefused.make({ reason: "publicationNotFound" });
          }
          return Effect.fail(refusal);
        },
        RateLimited: () => Effect.fail(Unavailable.make({ code: "http429" })),
        Unreadable: (unreadable) =>
          Effect.fail(Unavailable.make({ code: `http${unreadable.status}` })),
      });

    /** The publication at `host`, which the member may publish to: their own, or a team's where they are an owner or an editor. */
    const publicationFor = (token: string, host: string, me: string) =>
      Effect.gen(function* () {
        let after: string | null = null;
        for (let page = 1; page <= maxMemberPages; page += 1) {
          const found: typeof FoundPublication.Type = yield* ask(
            token,
            publicationAt,
            { after, host },
            FoundPublication,
          ).pipe(Effect.mapError(unanswered), Effect.flatMap(asked));
          const publication: (typeof FoundPublication.Type)["publication"] = found.publication;
          if (publication === null)
            return yield* SignInRefused.make({ reason: "publicationNotFound" });
          if (publication.author.id === me) return publication;
          const listed = publication.members.edges.find(({ node }) => node.user.id === me);
          if (listed !== undefined) {
            return publishingRoles.has(listed.node.role.toUpperCase())
              ? publication
              : yield* SignInRefused.make({ reason: "cannotPublish" });
          }
          // A member the visible list leaves out (Hashnode hides private members) is not refused: the first article says.
          const { hasNextPage, endCursor } = publication.members.pageInfo;
          if (!hasNextPage || endCursor === null || endCursor === undefined) return publication;
          after = endCursor;
        }
        return yield* Unavailable.make({ code: "tooManyMembers" });
      });

    const connect = ({
      identifier,
      secret,
    }: {
      readonly identifier: string;
      readonly secret: string;
    }) =>
      Effect.gen(function* () {
        const token = secret.trim();
        if (token === "") return yield* SignInRefused.make({ reason: "credentialsRefused" });
        const { me } = yield* ask(token, member, {}, Member).pipe(
          Effect.mapError(unanswered),
          Effect.flatMap(asked),
        );
        const own = me.publications.edges.map(({ node }) => node);
        const host = hostOf(identifier);
        let publication: {
          readonly id: string;
          readonly title: string;
          readonly url?: string | null | undefined;
        };
        if (identifier.trim() === "") {
          const [only, ...more] = own;
          if (only === undefined)
            return yield* SignInRefused.make({ reason: "publicationNotFound" });
          if (more.length > 0) return yield* SignInRefused.make({ reason: "publicationRequired" });
          publication = only;
        } else {
          const mine = own.find((known) => hostOf(known.url ?? "") === host);
          if (mine !== undefined) publication = mine;
          else if (host === "") return yield* SignInRefused.make({ reason: "publicationNotFound" });
          else publication = yield* publicationFor(token, host, me.id);
        }

        const title = publication.title.trim();
        const picture = me.profilePicture ?? "";
        const reached: Reached = {
          platformAccountId: publication.id,
          handle: hostOf(publication.url ?? "") || me.username,
          displayName: title === "" ? null : title,
          avatarUrl: picture.startsWith("https://") ? picture : null,
          secret: {
            accessToken: token,
            refreshToken: null,
            account: { id: publication.id, server: null },
          },
          lifetime: { _tag: "Lasting" },
          scopes: [],
        };
        return reached;
      });

    const adapter: SiteAccountAdapter = {
      platform: "hashnode",
      capabilities: { server: false, threads: false, maxMedia: 0, lookUp: true },
      signIn: { _tag: "Secret", connect },
    };
    return adapter;
  });

/** The article's calls on Hashnode. */
export const hashnodeSite = (settings: HashnodeSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const media = yield* MediaFiles;
    const ask = operate(http, settings.api);
    const cacheLife = settings.readCacheLife ?? Duration.minutes(1);

    const publicationOf = (granted: Granted) => granted.secret.account?.id ?? "";

    /** Hashnode's refusal: its UNAUTHENTICATED the token's; FORBIDDEN for want of Pro the plan's; an internal error Hashnode down; else what was sent. */
    const refusalOf = (
      answered: Exclude<Answered<unknown>, { readonly _tag: "Data" }>,
      upload: boolean,
    ): Refusal =>
      Match.value(answered).pipe(
        Match.withReturnType<Refusal>(),
        Match.tagsExhaustive({
          RateLimited: () => RateLimited.make({ code: null, retryAfterMillis: null }),
          Unreadable: (unreadable) =>
            PlatformUnavailable.make({ code: `http${unreadable.status}` }),
          Refused: (refused) => {
            if (refused.codes.includes("UNAUTHENTICATED")) return TokenExpired.make();
            if (refused.planRequired)
              return BadRequest.make({ code: refusalCodes.sitePlanRequired });
            const [first] = refused.codes;
            if (first === undefined || first === "INTERNAL_SERVER_ERROR")
              return PlatformUnavailable.make({ code: "internalError" });
            const code = first === "" ? "refused" : first.toLowerCase();
            return upload ? MediaRejected.make({ code }) : BadRequest.make({ code });
          },
        }),
      );

    /** One operation's data, or its refusal; no answer is Hashnode down. */
    const call = <A>(
      granted: Granted,
      sent: Operation,
      variables: Readonly<Record<string, Schema.Json | undefined>>,
      schema: Schema.Codec<A, unknown>,
      upload = false,
    ) =>
      ask(granted.secret.accessToken, sent, variables, schema).pipe(
        Effect.mapError(unreached),
        Effect.flatMap((answered) =>
          answered._tag === "Data"
            ? Effect.succeed(answered.data)
            : Effect.fail(refusalOf(answered, upload)),
        ),
      );

    /** One file: the address Hashnode's CDN serves it at. */
    const upload =
      (granted: Granted) => (file: Parameters<typeof media.bytes>[0], bytes: Uint8Array) =>
        Effect.gen(function* () {
          // No SVG either: the media model delivers none.
          if (file.byteSize > maxImageBytes || !file.contentType.startsWith("image/")) {
            return yield* MediaRejected.make({ code: "image_not_taken" });
          }
          const { presignedPut } = (yield* call(
            granted,
            imageUpload,
            { input: { contentType: file.contentType } },
            Upload,
            true,
          )).createImageUploadURL;
          const address = URL.parse(presignedPut.url);
          if (address === null) return yield* PlatformUnavailable.make({ code: "uploadAddress" });
          const put = yield* http
            .send({
              url: address,
              method: "PUT",
              headers: { "content-type": file.contentType },
              body: bytes,
              timeout: "10 minutes",
            })
            .pipe(Effect.mapError(unreached));
          if (put.status >= 500)
            return yield* PlatformUnavailable.make({ code: `http${put.status}` });
          if (put.status < 200 || put.status >= 300)
            return yield* MediaRejected.make({ code: `upload_${put.status}` });
          const confirmed = (yield* call(
            granted,
            confirmImage,
            { input: { key: presignedPut.key } },
            Confirmed,
            true,
          )).confirmImageUpload;
          if (!confirmed.ok) return yield* MediaRejected.make({ code: "upload_not_confirmed" });

          const url = confirmed.cdnUrl ?? presignedPut.cdnUrl;
          const taken: SiteFile = { siteMediaId: url, url };
          return taken;
        });

    const contentOf = (content: Content, addresses: ReadonlyMap<MediaAssetId, SiteFile>) => {
      const cover = content.coverId === null ? undefined : addresses.get(content.coverId);
      return {
        title: content.title.trim(),
        contentMarkdown: articleMarkdown(content.body, urlsOf(addresses), "commonmark"),
        subtitle: content.excerpt,
        tags: content.tags.map((name) => ({ name: name.trim(), slug: hashnodeSlugOf(name) })),
        cover: cover?.url ?? null,
      };
    };

    const postInput = (fields: ReturnType<typeof contentOf>) => ({
      title: fields.title,
      contentMarkdown: fields.contentMarkdown,
      subtitle: fields.subtitle,
      tags: fields.tags,
      coverImage: fields.cover,
    });
    const draftInput = (fields: ReturnType<typeof contentOf>) => ({
      title: fields.title,
      contentMarkdown: fields.contentMarkdown,
      subtitle: fields.subtitle,
      tags: fields.tags,
      ...(fields.cover === null ? {} : { coverImageOptions: { coverImageURL: fields.cover } }),
    });

    /** The post, or the draft, a call made: of the article's title and Markdown, within the call's window. */
    const lookUp = (call: SiteCall, startedAt: DateTime.Utc): Effect.Effect<Search, Refusal> =>
      Effect.gen(function* () {
        const { addresses, complete } = yield* siteFilesOf(
          call,
          call.content,
          media,
          upload(call),
          false,
        );
        const expected = contentOf(call.content, addresses);
        const draft = call.content.siteStatus === "draft";
        const listed: ReadonlyArray<FoundPost> = draft
          ? ((yield* call_(call, recentDrafts, Drafts)).publication?.drafts.edges ?? []).map(
              ({ node }) => node,
            )
          : ((yield* call_(call, recentPosts, Posts)).publication?.posts.edges ?? []).map(
              ({ node }) => node,
            );

        const matching = listed.filter(
          (post) =>
            (post.title ?? "").trim() === expected.title &&
            (!complete ||
              (post.content?.markdown ?? "").trim() === expected.contentMarkdown.trim()) &&
            inWindow(startedAt, draft ? post.updatedAt : post.publishedAt),
        );
        return searched(
          matching.map((post) => ({
            platformPostId: draft ? `${draftPrefix}${post.id}` : post.id,
            permalink: draft ? null : webAddress(post.url),
          })),
        );
      });

    const call_ = <A>(granted: Granted, sent: Operation, schema: Schema.Codec<A, unknown>) =>
      call(granted, sent, { id: publicationOf(granted) }, schema);

    const publish = (siteCall: SiteCall) =>
      Effect.gen(function* () {
        const { addresses } = yield* siteFilesOf(
          siteCall,
          siteCall.content,
          media,
          upload(siteCall),
          true,
        );
        const fields = contentOf(siteCall.content, addresses);
        const draft = siteCall.content.siteStatus === "draft";
        const input = {
          ...(draft ? draftInput(fields) : postInput(fields)),
          publicationId: publicationOf(siteCall),
        };
        // The step that makes the post: once it may have reached Hashnode, it is looked for, never sent again.
        const made = Schema.Union([Drafted, Published]);
        const answered = yield* ask(
          siteCall.secret.accessToken,
          draft ? createDraft : publishPost,
          { input },
          made,
        ).pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)));
        if (answered._tag === "NoAnswer") {
          if (answered.sent === "unsent") return yield* unreached(answered);
          return yield* settledBy(lookUp(siteCall, siteCall.startedAt), "noResponse");
        }
        if (answered._tag === "Data") {
          const data = answered.data;
          const live: Live =
            "createDraft" in data
              ? {
                  _tag: "Live",
                  platformPostId: `${draftPrefix}${data.createDraft.draft.id}`,
                  permalink: null,
                  found: false,
                }
              : {
                  _tag: "Live",
                  platformPostId: data.publishPost.post.id,
                  permalink: webAddress(data.publishPost.post.url),
                  found: false,
                };
          return live;
        }
        const refusal = refusalOf(answered, false);
        // A code Hashnode does not document as a refusal, no answer it can read, or its own error, say nothing of whether the post was made.
        if (refusal._tag === "BadRequest" && commitRefusals.has(refusal.code))
          return yield* refusal;
        if (refusal._tag === "TokenExpired" || refusal._tag === "RateLimited")
          return yield* refusal;
        return yield* settledBy(lookUp(siteCall, siteCall.startedAt), "noResponse");
      });

    const resume = (siteCall: SiteCall): Effect.Effect<Live | Unknown, Refusal> =>
      settledBy(lookUp(siteCall, siteCall.startedAt), "interrupted");

    /** Never while Hashnode's cached reads may still hide a post the earlier call made: the search waits, as Hashnode unavailable. */
    const find = (siteCall: SiteCall) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        if (DateTime.isLessThan(now, DateTime.addDuration(siteCall.startedAt, cacheLife)))
          return yield* PlatformUnavailable.make({ code: "readCache" });

        const outcome = yield* lookUp(siteCall, siteCall.since);

        return asFind(outcome);
      });

    const update = (change: SiteChange) =>
      Effect.gen(function* () {
        if (change.content === null) return yield* BadRequest.make({ code: "noPendingUpdate" });
        const { addresses } = yield* siteFilesOf(
          change,
          change.content,
          media,
          upload(change),
          true,
        );
        const fields = contentOf(change.content, addresses);
        yield* change.platformPostId.startsWith(draftPrefix)
          ? call(
              change,
              updateDraft,
              {
                input: {
                  ...draftInput(fields),
                  draftId: change.platformPostId.slice(draftPrefix.length),
                },
              },
              Schema.Unknown,
            )
          : call(
              change,
              updatePost,
              { input: { ...postInput(fields), id: change.platformPostId } },
              Schema.Unknown,
            );
      });

    /** Removed from the publication; one gone already is done. */
    const unpublish = (change: SiteChange) =>
      (change.platformPostId.startsWith(draftPrefix)
        ? call(
            change,
            deleteDraft,
            { input: { draftId: change.platformPostId.slice(draftPrefix.length) } },
            Schema.Unknown,
          )
        : call(change, removePost, { input: { id: change.platformPostId } }, Schema.Unknown)
      ).pipe(
        Effect.asVoid,
        Effect.catchIf(
          (failure) => failure._tag === "BadRequest" && failure.code === "not_found",
          () => Effect.void,
        ),
      );

    const adapter: SiteAdapter = { publish, resume, find, unpublish, update };
    return adapter;
  });
