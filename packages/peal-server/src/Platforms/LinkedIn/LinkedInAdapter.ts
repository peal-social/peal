import {
  createAccessToken,
  createPost,
  deletePost,
  finalizeUploadVideo,
  findOrganizationAclsByRoleAssignee,
  findPostsByAuthor,
  getDocument,
  getOrganization,
  getUserinfo,
  getVideo,
  initializeUploadDocument,
  initializeUploadImage,
  initializeUploadVideo,
  updatePost,
} from "@distilled.cloud/linkedin/linkedin";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { LinkedInOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { ownRefusalCodes } from "peal-domain-publishing/Send/RefusalCodes";
import type { Login } from "peal-domain-social-accounts/Platform";
import type { Looks } from "../../Publishing/LookupsLive.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  CallRefusal,
  Grant,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
  Renewed,
  ReplyCall,
} from "../Adapter.ts";
import { CallNotes } from "../CallNotes.ts";
import { bodyAs, unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles, streamOf } from "../MediaFiles.ts";
import { clientErrors, type OAuthClient, scopesOf, type TokenAnswer } from "../OAuthCode.ts";
import { type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { answerAs } from "../SdkHttp.ts";
import {
  authorUrnOf,
  commentsPage,
  createComment,
  type Failed,
  failedOfAnswer,
  isOrganization,
  onLinkedIn,
  postUrn,
  put,
  putStream,
  refusalOf,
  tokenOf,
  tokenRefused,
  uploadUrlOf,
} from "./LinkedInApi.ts";
import { linkedinLookup } from "./LinkedInLookups.ts";
import type { LinkedInSettings } from "./LinkedInSettings.ts";
import { littleTextOf } from "./LittleText.ts";

// LinkedIn, through two apps on one redirect: a member's profile (OpenID
// Connect and "Share on LinkedIn", self-serve) and the company pages a
// member administers (the Community Management API, which LinkedIn grants
// an app that has no other product). Both sign in with the authorization
// code and the client secret (no PKCE). Which app a sign-in goes through
// is the way in the member chose (`login`: `linkedinPage`, else the
// profile's app where it is registered; `capabilities.logins` offers those
// this server has); the app is kept with the state, and a token's
// account says which it was (a page's id is its URN). A page's token
// carries, as its account's `server`, the member it belongs to, whose
// calls LinkedIn counts. From the old server's `linkedin-authorizer.ts`,
// `linkedin-pages-authorizer.ts`, `linkedin-client.ts`,
// `linkedin-documents.ts`, `linkedin-confirmation.ts`,
// `linkedin-first-comment.ts` and `linkedin-refusal.ts`.
//
// Uploads: images through the Images API, videos through the Videos API in
// the parts it asks for (their ETags finalize it), PDFs through the
// Documents API; a video or document is processed before a post can show
// it. The post is one `createPost`, its URN in `x-restli-id`. Every call
// to LinkedIn's API goes through its SDK (`LinkedInApi.ts`) but the reads
// it cannot make, marked there as SDK gaps.
// LinkedIn has no idempotency key; a member's token cannot read posts back
// (`r_member_social` is closed), so a member's lost post stays unknown; a
// page's is looked for among the page's newest.

/** What a member's profile asks for: who they are, and posting as them. */
export const profileScopes = ["openid", "profile", "w_member_social"] as const;

/** What the pages' app asks for: posting as a page, reading its posts back, listing the member's pages and their statistics. */
export const pageScopes = [
  "r_organization_social",
  "rw_organization_admin",
  "w_organization_social",
] as const;

/** Reading a page's comments and answering them, asked where the inbox reads LinkedIn. */
export const commentScopes = ["r_organization_social_feed", "w_organization_social_feed"] as const;

/** The roles that post a page's own updates. */
const postingRoles: ReadonlySet<string> = new Set(["ADMINISTRATOR", "CONTENT_ADMINISTRATOR"]);

// How many roles one call lists, and how many calls a sign-in makes at most.
const rolesPerPage = 100;
const rolePages = 10;
// How many pages a sign-in offers: each costs a call to read its name, of a member's hundred a day.
const offeredPages = 25;

const imageTypes: ReadonlySet<string> = new Set(["image/gif", "image/jpeg", "image/png"]);
// From the Videos API: MP4 of 75 KB to 500 MB.
const minVideoBytes = 75_000;
// When the token may not read a video or document back, how many looks before posting anyway.
const blindPolls = 6;
// How far LinkedIn's clock may be behind Peal's.
const clockSkew = Duration.minutes(1);
// A page's newest posts a look-up reads.
const recentPosts = 10;

const organizationUrn = /^urn:li:organization:(?<id>\d+)$/u;

// What the adapter reads of LinkedIn's answers, checked against these
// schemas rather than the SDK's whole outputs (`answerAs`). The role
// finder's `paging.total`, which LinkedIn sends, is not in the SDK's types.
const UserInfo = Schema.Struct({
  sub: Schema.NonEmptyString,
  name: Schema.optional(Schema.String),
  given_name: Schema.optional(Schema.String),
  family_name: Schema.optional(Schema.String),
  picture: Schema.optional(Schema.String),
});
const Roles = Schema.Struct({
  elements: Schema.Struct({
    organization: Schema.optional(Schema.String),
    organizationTarget: Schema.optional(Schema.String),
    role: Schema.optional(Schema.String),
    roleAssignee: Schema.optional(Schema.String),
    state: Schema.optional(Schema.String),
  }).pipe(Schema.Array, Schema.optional),
  paging: Schema.optional(Schema.Struct({ total: Schema.optional(Schema.Number) })),
});
const Organization = Schema.Struct({
  localizedName: Schema.optional(Schema.String),
  vanityName: Schema.optional(Schema.String),
});
const AuthorPosts = Schema.Struct({
  elements: Schema.Struct({
    id: Schema.optional(Schema.String),
    commentary: Schema.optional(Schema.String),
    createdAt: Schema.optional(Schema.Number),
    lifecycleState: Schema.optional(Schema.String),
  }).pipe(Schema.Array, Schema.optional),
});

const UploadInstruction = Schema.Struct({
  firstByte: Schema.Int,
  lastByte: Schema.Int,
  uploadUrl: Schema.NonEmptyString,
});
const UploadInstructions = Schema.NonEmptyArray(UploadInstruction);
// What the comments' read written by hand (an SDK gap, `LinkedInApi.ts`) gives back.
const Comments = Schema.Struct({
  elements: Schema.Array(
    Schema.Struct({
      actor: Schema.optional(Schema.String),
      commentUrn: Schema.optional(Schema.String),
      id: Schema.optional(Schema.String),
      created: Schema.optional(Schema.Struct({ time: Schema.optional(Schema.Number) })),
      message: Schema.optional(Schema.Struct({ text: Schema.optional(Schema.String) })),
    }),
  ),
});

type UploadInstruction = typeof UploadInstruction.Type;

/** What a post shows besides its text, once uploaded and processed. */
type Content =
  | { readonly _tag: "Text" }
  | {
      readonly _tag: "Article";
      readonly source: string;
      readonly title: string;
      readonly description: string | null;
      readonly thumbnail: string | null;
    }
  | {
      readonly _tag: "Images";
      readonly images: ReadonlyArray<{ readonly id: string; readonly altText: string }>;
    }
  | { readonly _tag: "Document"; readonly document: string; readonly title: string }
  | { readonly _tag: "Video"; readonly video: string };

const optionsOf = (call: {
  readonly options: PublishCall["options"];
}): LinkedInOptions | undefined =>
  call.options?.platform === "linkedin" ? call.options : undefined;

const visibilities = {
  public: "PUBLIC",
  connections: "CONNECTIONS",
  loggedIn: "LOGGED_IN",
} as const;

const permalinkOf = (urn: string) =>
  postUrn.test(urn) ? `https://www.linkedin.com/feed/update/${urn}/` : null;

const altTextOf = (altText: string) => (altText.trim() === "" ? {} : { altText });

/** The `content` field of a post, from what it shows. */
const contentOf = (content: Content) => {
  switch (content._tag) {
    case "Text":
      return {};
    case "Article":
      return {
        content: {
          article: {
            source: content.source,
            title: content.title,
            ...(content.description === null ? {} : { description: content.description }),
            ...(content.thumbnail === null ? {} : { thumbnail: content.thumbnail }),
          },
        },
      };
    case "Images": {
      const [only, ...others] = content.images;
      return only !== undefined && others.length === 0
        ? { content: { media: { id: only.id, ...altTextOf(only.altText) } } }
        : {
            content: {
              multiImage: {
                images: content.images.map(({ id, altText }) => ({ id, ...altTextOf(altText) })),
              },
            },
          };
    }
    case "Document":
      return { content: { media: { id: content.document, title: content.title } } };
    case "Video":
      return { content: { media: { id: content.video } } };
  }
};

/** The parts of a video upload in order, covering the file, each starting where the last ended; none otherwise. */
const partsOf = (
  instructions: ReadonlyArray<UploadInstruction>,
  byteSize: number,
): ReadonlyArray<UploadInstruction> | null => {
  const sorted = instructions.toSorted((left, right) => left.firstByte - right.firstByte);
  const contiguous = sorted.every(
    (part, index) =>
      part.lastByte >= part.firstByte &&
      part.firstByte === (index === 0 ? 0 : (sorted[index - 1]?.lastByte ?? -1) + 1),
  );
  return contiguous && sorted.at(-1)?.lastByte === byteSize - 1 ? sorted : null;
};

export const linkedinAdapter = (settings: LinkedInSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const now = () => Date.now();
    /** One SDK call as the account (or, for the token endpoint, as nobody). */
    const on = (accessToken: string | null) => onLinkedIn(http, settings, accessToken);

    /** The account a grant posts as: a member's OpenID subject, or a page's URN. */
    const accountOf = (secret: Secret) =>
      secret.account === undefined || secret.account.id === ""
        ? Effect.fail(TokenRefused.make())
        : Effect.succeed(secret.account.id);

    // --- Signing in -------------------------------------------------------

    /** The token endpoint, with the app's client id and secret in its form; the answer's token, or none when it has none. */
    const tokenCall = (
      client: OAuthClient,
      fields: {
        readonly grant_type: string;
        readonly code?: string;
        readonly redirect_uri?: string;
        readonly refresh_token?: string;
      },
    ) =>
      createAccessToken({
        ...fields,
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }).pipe(on(null), Effect.map(tokenOf));

    /** The name of the token endpoint's OAuth refusal (`invalid_client`…), when it answered one. */
    const oauthErrorOf = (failed: Failed) =>
      failed._tag === "Answered" ? (failed.error.error ?? null) : null;

    const appOf = (
      login: Login | null,
    ): { readonly kind: "profiles" | "pages"; readonly client: OAuthClient } | null => {
      if (login === "linkedinPage" && settings.pages !== null)
        return { kind: "pages", client: settings.pages };
      if (login !== "linkedinPage" && settings.profiles !== null)
        return { kind: "profiles", client: settings.profiles };
      if (settings.pages !== null) return { kind: "pages", client: settings.pages };
      return null;
    };

    const askedOf = (kind: "profiles" | "pages"): ReadonlyArray<string> =>
      kind === "profiles"
        ? profileScopes
        : settings.inbox
          ? [...pageScopes, ...commentScopes]
          : pageScopes;

    const start = ({
      state,
      redirectUri,
      login,
    }: {
      readonly state: string;
      readonly redirectUri: string;
      readonly server: string | null;
      readonly login?: Login | null;
    }) =>
      Effect.gen(function* () {
        const app = appOf(login ?? null);
        if (app === null) return yield* SignInRefused.make({ reason: "failed" });
        const url = new URL(settings.authorization);
        url.search = new URLSearchParams({
          client_id: app.client.clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: askedOf(app.kind).join(" "),
          state,
        }).toString();
        // Without PKCE, what the callback needs is which app it was.
        return { url: url.href, kept: app.kind, server: null };
      });

    /** A sign-in's step LinkedIn did not take: no answer or down, or refused. */
    const signInRefusal = (failed: Failed) => {
      if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
      if (failed._tag === "Answered" && (failed.status === 429 || failed.status >= 500))
        return Unavailable.make({ code: `http${failed.status}` });
      return SignInRefused.make({ reason: "failed" });
    };

    const exchange = (client: OAuthClient, code: string, redirectUri: string) =>
      Effect.gen(function* () {
        const token = yield* tokenCall(client, {
          code,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
        }).pipe(
          Effect.mapError((failed) => {
            const error = oauthErrorOf(failed);
            if (error !== null && clientErrors.has(error))
              return Unavailable.make({ code: "clientRefused" });
            return failed._tag === "Answered" && (failed.status === 400 || failed.status === 401)
              ? SignInRefused.make({ reason: "denied" })
              : signInRefusal(failed);
          }),
        );
        return yield* Effect.fromOption(token, () => SignInRefused.make({ reason: "failed" }));
      });

    const lifetimeOf = (token: TokenAnswer, at: DateTime.Utc) => {
      const expiresAt = DateTime.addDuration(
        at,
        Duration.seconds(
          token.expires_in !== undefined && token.expires_in > 0 ? token.expires_in : 60 * 86_400,
        ),
      );
      return token.refresh_token === undefined || token.refresh_token === ""
        ? { _tag: "Expiring" as const, issuedAt: at, expiresAt }
        : // Renewed a week ahead: LinkedIn's refresh token lasts a year from the sign-in.
          {
            _tag: "Renewable" as const,
            expiresAt,
            renewAt: DateTime.subtractDuration(expiresAt, Duration.days(7)),
          };
    };

    const member = (client: OAuthClient, code: string, redirectUri: string) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        const token = yield* exchange(client, code, redirectUri);
        const scopes = scopesOf(token, profileScopes);
        if (!scopes.includes("w_member_social"))
          return yield* SignInRefused.make({ reason: "denied" });
        const user = yield* getUserinfo({}).pipe(
          answerAs(UserInfo),
          on(token.access_token),
          Effect.mapError(signInRefusal),
        );
        const sub = user.sub;
        const name = (
          user.name ??
          [user.given_name, user.family_name].filter((part) => part !== undefined).join(" ")
        ).trim();
        const reached: Reached = {
          platformAccountId: sub,
          // Members have no handle the API gives: their name stands for it.
          handle: name === "" ? "LinkedIn member" : name,
          displayName: null,
          avatarUrl: user.picture ?? null,
          // Only partners get refresh tokens for profiles: Peal keeps none, and the member reconnects.
          secret: {
            accessToken: token.access_token,
            refreshToken: null,
            account: { id: sub, server: `urn:li:person:${sub}` },
          },
          lifetime: lifetimeOf({ ...token, refresh_token: undefined }, at),
          scopes,
        };
        return [reached];
      });

    /** The member's approved roles, a page at a time, to `paging.total` or an empty page. */
    const rolesOf = (accessToken: string) =>
      Effect.gen(function* () {
        const roles: Array<NonNullable<typeof Roles.Type.elements>[number]> = [];
        for (let page = 0; page < rolePages; page += 1) {
          const listed = yield* findOrganizationAclsByRoleAssignee({
            state: "APPROVED",
            count: rolesPerPage,
            start: roles.length,
          }).pipe(answerAs(Roles), on(accessToken), Effect.mapError(signInRefusal));
          const elements = listed.elements ?? [];
          roles.push(...elements);
          if (
            elements.length === 0 ||
            roles.length >= (listed.paging?.total ?? Number.POSITIVE_INFINITY)
          )
            break;
        }
        return roles;
      });

    const pages = (client: OAuthClient, code: string, redirectUri: string) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        const token = yield* exchange(client, code, redirectUri);
        const scopes = scopesOf(token, askedOf("pages"));
        // An app without the Community Management API gets a token that posts to no page.
        if (!scopes.includes("w_organization_social"))
          return yield* SignInRefused.make({ reason: "denied" });
        const roles = yield* rolesOf(token.access_token);
        const owner =
          roles.find(({ roleAssignee }) => (roleAssignee ?? "").startsWith("urn:li:person:"))
            ?.roleAssignee ?? null;
        const ids = [
          ...new Set(
            roles
              .filter(({ role, state }) => state === "APPROVED" && postingRoles.has(role ?? ""))
              .flatMap(({ organization, organizationTarget }) => {
                const id =
                  organizationUrn.exec(organization ?? "")?.groups?.["id"] ??
                  organizationUrn.exec(organizationTarget ?? "")?.groups?.["id"];
                return id === undefined ? [] : [id];
              }),
          ),
        ].slice(0, offeredPages);
        const reached: Array<Reached> = [];
        for (const id of ids) {
          // A page's name: its own entity, which its administrators read; its id when it shows none.
          const found = yield* getOrganization({ organizationId: id }).pipe(
            answerAs(Organization),
            on(token.access_token),
            Effect.option,
          );
          const name = Option.getOrNull(
            Option.flatMap(found, ({ localizedName }) =>
              Option.fromNullishOr(localizedName?.trim() || null),
            ),
          );
          const vanity = Option.getOrNull(
            Option.flatMap(found, ({ vanityName }) =>
              Option.fromNullishOr(vanityName?.trim() || null),
            ),
          );
          reached.push({
            platformAccountId: `urn:li:organization:${id}`,
            handle: vanity ?? name ?? id,
            displayName: name,
            avatarUrl: null,
            secret: {
              accessToken: token.access_token,
              refreshToken: token.refresh_token ?? null,
              account: { id: `urn:li:organization:${id}`, server: owner },
            },
            lifetime: lifetimeOf(token, at),
            scopes,
          });
        }
        return reached;
      });

    const complete = ({
      code,
      redirectUri,
      kept,
    }: {
      readonly code: string;
      readonly redirectUri: string;
      readonly kept: string;
    }) =>
      Effect.gen(function* () {
        const app = appOf(kept === "pages" ? "linkedinPage" : "linkedinProfile");
        if (app === null || app.kind !== kept)
          return yield* SignInRefused.make({ reason: "failed" });
        return app.kind === "pages"
          ? yield* pages(app.client, code, redirectUri)
          : yield* member(app.client, code, redirectUri);
      });

    /**
     * A page's token, renewed with the refresh token an app LinkedIn
     * approved for it gets (a year from the sign-in, which a refresh does
     * not extend). A member's profile has none: refused, the member
     * reconnects. A refusal naming the operator's app, an outage or no
     * answer keeps the set.
     */
    const renew = (grant: Grant) =>
      Effect.gen(function* () {
        const refreshToken = grant.secret.refreshToken;
        const account = grant.secret.account?.id ?? "";
        if (
          refreshToken === null ||
          refreshToken === "" ||
          !isOrganization(account) ||
          settings.pages === null
        )
          return yield* TokenRefused.make();
        const at = yield* DateTime.now;
        const answer = yield* tokenCall(settings.pages, {
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }).pipe(
          Effect.mapError((failed) => {
            if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
            // The refresh token still works: an answer that cannot be read is tried again later.
            if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
            if (failed.status === 429 || failed.status >= 500)
              return Unavailable.make({ code: `http${failed.status}` });
            const error = oauthErrorOf(failed);
            if (error !== null && clientErrors.has(error))
              return Unavailable.make({ code: "clientRefused" });
            // Only LinkedIn's OAuth refusal, or a 400 or 401, is the refresh token's; another status is something on the way.
            return error !== null || failed.status === 400 || failed.status === 401
              ? TokenRefused.make()
              : Unavailable.make({ code: `http${failed.status}` });
          }),
        );
        if (Option.isNone(answer)) return yield* Unavailable.make({ code: "unreadableAnswer" });
        const token = answer.value;
        const renewed: Renewed = {
          secret: {
            ...grant.secret,
            accessToken: token.access_token,
            refreshToken: token.refresh_token ?? refreshToken,
          },
          lifetime: lifetimeOf(
            { ...token, refresh_token: token.refresh_token ?? refreshToken },
            at,
          ),
          scopes: scopesOf(token, grant.secret.scopes ?? pageScopes),
        };
        return renewed;
      });

    // --- Publishing -------------------------------------------------------

    const asMedia = (failed: Failed): CallRefusal => refusalOf(failed, "media", now());

    /** Bytes sent to an upload address: a 2xx, or what the refusal means. */
    const stored = (answer: PlatformAnswer) =>
      answer.status >= 200 && answer.status < 300
        ? Effect.succeed(answer)
        : Effect.fail(asMedia(failedOfAnswer(answer, now())));

    /** A 2xx whose fields LinkedIn documents as there, missing: unreadable. */
    const unreadable = () => Unavailable.make({ code: "unreadableAnswer" });

    const uploadImage = (
      secret: Secret,
      owner: string,
      workspaceId: PublishCall["workspaceId"],
      attached: PublishCall["media"][number],
    ) =>
      Effect.gen(function* () {
        const file = yield* files.deliver({ workspaceId, assetId: attached.assetId });
        if (file.kind !== "image" || !imageTypes.has(file.contentType))
          return yield* MediaRefused.make({ code: "unsupportedType" });
        const { value } = yield* initializeUploadImage({ initializeUploadRequest: { owner } }).pipe(
          on(secret.accessToken),
          Effect.mapError(asMedia),
        );
        const image = value?.image ?? "";
        if (image === "") return yield* unreadable();
        const url = yield* uploadUrlOf(value?.uploadUrl, settings.api);
        yield* put(http, secret.accessToken, url, yield* files.bytes(file)).pipe(
          Effect.mapError(unanswered),
          Effect.flatMap(stored),
        );
        return { id: image, altText: attached.altText };
      });

    /** Waits while LinkedIn processes a video or document; a token that may not read it back waits a little, then goes. */
    const processed = (
      secret: Secret,
      asset: { readonly _tag: "Video" | "Document"; readonly urn: string },
    ) =>
      Effect.gen(function* () {
        let unread = 0;
        for (let poll = 0; poll < settings.processingPolls; poll += 1) {
          const read =
            asset._tag === "Video"
              ? getVideo({ videoId: asset.urn })
              : getDocument({ documentId: asset.urn });
          const status = yield* read.pipe(
            on(secret.accessToken),
            Effect.map((found) => found.status ?? null),
            Effect.catch((failed: Failed) =>
              failed._tag === "Answered" && failed.status === 403
                ? Effect.succeed("unreadable" as const)
                : Effect.fail(asMedia(failed)),
            ),
          );
          if (status === "unreadable") {
            unread += 1;
            if (unread >= blindPolls) return;
          } else {
            if (status === null) return yield* unreadable();
            if (status === "AVAILABLE") return;
            if (status === "PROCESSING_FAILED")
              return yield* MediaRefused.make({ code: "processingFailed" });
          }
          yield* Effect.sleep(settings.processingPoll);
        }
        return yield* Unavailable.make({ code: "mediaProcessing" });
      });

    const uploadVideo = (
      secret: Secret,
      owner: string,
      file: Parameters<MediaFiles["Service"]["bytes"]>[0],
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          // One of the process's upload slots for the whole file, held until the upload ends.
          yield* files.hold(file);
          if (file.contentType !== "video/mp4")
            return yield* MediaRefused.make({ code: "unsupportedType" });
          if (file.byteSize < minVideoBytes) return yield* MediaRefused.make({ code: "tooSmall" });
          const { value } = yield* initializeUploadVideo({
            initializeUploadRequest: {
              owner,
              fileSizeBytes: file.byteSize,
              uploadCaptions: false,
              uploadThumbnail: false,
            },
          }).pipe(on(secret.accessToken), Effect.mapError(asMedia));
          const video = value?.video ?? "";
          const instructions = Schema.decodeUnknownOption(UploadInstructions)(
            value?.uploadInstructions,
          );
          if (video === "" || value?.uploadToken === undefined || Option.isNone(instructions))
            return yield* unreadable();
          const parts = partsOf(instructions.value, file.byteSize);
          if (parts === null) return yield* Unavailable.make({ code: "uploadPlan" });
          const etags: Array<string> = [];
          for (const part of parts) {
            // One part read, sent to its presigned address (no token: it is LinkedIn's storage), dropped.
            const bytes = yield* files.slice(file, {
              start: part.firstByte,
              end: part.lastByte + 1,
            });
            const url = yield* uploadUrlOf(part.uploadUrl, settings.api);
            const sent = yield* put(http, null, url, bytes).pipe(Effect.mapError(unanswered));
            if (sent.status < 200 || sent.status >= 300) {
              // A presigned address refused or expired, or LinkedIn busy: a new upload gets new ones.
              return yield* sent.status >= 500 || [401, 403, 408, 409, 429].includes(sent.status)
                ? Unavailable.make({ code: `http${sent.status}` })
                : MediaRefused.make({ code: `http${sent.status}` });
            }
            const etag = sent.headers["etag"];
            if (etag === undefined) return yield* Unavailable.make({ code: "noEtag" });
            etags.push(etag);
          }
          yield* finalizeUploadVideo({
            finalizeUploadRequest: {
              video,
              uploadToken: value.uploadToken,
              uploadedPartIds: etags,
            },
          }).pipe(on(secret.accessToken), Effect.mapError(asMedia));
          yield* processed(secret, { _tag: "Video", urn: video });
          return video;
        }),
      );

    const uploadDocument = (
      secret: Secret,
      owner: string,
      file: Parameters<MediaFiles["Service"]["bytes"]>[0],
    ) =>
      Effect.gen(function* () {
        if (file.contentType !== "application/pdf")
          return yield* MediaRefused.make({ code: "unsupportedType" });
        const { value } = yield* initializeUploadDocument({
          initializeUploadRequest: { owner },
        }).pipe(on(secret.accessToken), Effect.mapError(asMedia));
        const document = value?.document ?? "";
        if (document === "") return yield* unreadable();
        const url = yield* uploadUrlOf(value?.uploadUrl, settings.api);
        // Streamed, after one of the process's upload slots is taken: a document may be 100 MB.
        yield* Effect.scoped(
          files
            .hold(file)
            .pipe(Effect.andThen(putStream(http, secret.accessToken, url, streamOf(files, file)))),
        ).pipe(
          Effect.mapError((failed) => (failed._tag === "NoAnswer" ? unanswered(failed) : failed)),
          Effect.flatMap(stored),
        );
        yield* processed(secret, { _tag: "Document", urn: document });
        return document;
      });

    /** Uploads what the post shows: a link's card (one image at most), one document, one video, or images. */
    const contentFor = (call: PublishCall, owner: string) =>
      Effect.gen(function* () {
        const secret = call.grant.secret;
        const options = optionsOf(call);
        if (options?.linkUrl !== undefined && options.linkTitle !== undefined) {
          const [first, ...others] = call.media;
          if (others.length > 0) return yield* ContentRefused.make({ code: "linkWithMedia" });
          const thumbnail =
            first === undefined
              ? null
              : (yield* uploadImage(secret, owner, call.workspaceId, first)).id;
          const description = options.linkDescription?.trim() ?? "";
          const article: Content = {
            _tag: "Article",
            source: options.linkUrl,
            title: options.linkTitle,
            description: description === "" ? null : description,
            thumbnail,
          };
          return article;
        }
        if (call.media.length === 0) return { _tag: "Text" } satisfies Content;
        const delivered = [];
        for (const attached of call.media)
          delivered.push({
            attached,
            file: yield* files.deliver({
              workspaceId: call.workspaceId,
              assetId: attached.assetId,
            }),
          });
        const [first] = delivered;
        if (first !== undefined && delivered.some(({ file }) => file.kind === "document")) {
          if (delivered.length !== 1)
            return yield* MediaRefused.make({ code: "documentWithOtherMedia" });
          const title = options?.documentTitle?.trim() || first.file.fileName;
          return {
            _tag: "Document",
            document: yield* uploadDocument(secret, owner, first.file),
            title,
          } satisfies Content;
        }
        if (first !== undefined && delivered.some(({ file }) => file.kind === "video")) {
          if (delivered.length !== 1)
            return yield* MediaRefused.make({ code: "videoWithOtherMedia" });
          return {
            _tag: "Video",
            video: yield* uploadVideo(secret, owner, first.file),
          } satisfies Content;
        }
        const images = [];
        for (const { attached } of delivered)
          images.push(yield* uploadImage(secret, owner, call.workspaceId, attached));
        return { _tag: "Images", images } satisfies Content;
      });

    const commentaryOf = (call: PublishCall) =>
      littleTextOf(call.text, optionsOf(call)?.mentions ?? []);

    /**
     * The step that makes the post visible: `createPost`. No answer, a 5xx,
     * or a 2xx without its URN may mean it is live: unknown, never sent
     * again.
     */
    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        const account = yield* accountOf(call.grant.secret);
        const author = authorUrnOf(account);
        // A thread goes on as the post's comments, a page's own; a profile takes none.
        if (call.replyTo !== null)
          return yield* ContentRefused.make({ code: ownRefusalCodes.partsNotSupported });
        const content = yield* contentFor(call, author);
        const options = optionsOf(call);
        const body = {
          author,
          commentary: commentaryOf(call),
          visibility: visibilities[options?.visibility ?? "public"],
          distribution: {
            feedDistribution: "MAIN_FEED",
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          lifecycleState: "PUBLISHED",
          isReshareDisabledByAuthor: options?.disableReshare === true,
          ...contentOf(content),
        };
        // Noted before the visible step goes: a resume that finds no note knows nothing went.
        yield* notes.note(call.idempotencyKey, "post");
        const made = yield* createPost(body).pipe(on(call.grant.secret.accessToken), Effect.result);
        if (made._tag === "Failure") {
          const failed = made.failure;
          if (failed._tag === "NoAnswer") return yield* unknownOutcome(failed.noAnswer);
          // A 2xx LinkedIn answered in another shape: the post may be live.
          if (failed._tag === "Unreadable")
            return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
          if (failed.status >= 500)
            return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
          return yield* refusalOf(failed, "post", now());
        }
        const urn = made.success.xRestliId?.trim() ?? "";
        if (urn === "") return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
        return { _tag: "Live", platformPostId: urn, permalink: permalinkOf(urn) } satisfies Outcome;
      });

    /**
     * A page's post whose answer was lost is looked for among the page's
     * newest (the Posts API's `q=author` finder): the only one made since
     * the call started whose commentary is the very text sent. A member's
     * token cannot read posts back, and a post without words looks like
     * any other: unknown, never sent again.
     */
    const resume = (call: PublishCall) =>
      Effect.gen(function* () {
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        // No note: the call stopped before the post was sent, which is safe to send now.
        if (Option.isNone(yield* notes.read(call.idempotencyKey))) return yield* publish(call);
        const account = yield* accountOf(call.grant.secret);
        const sent = commentaryOf(call);
        if (!isOrganization(account) || sent.trim() === "") return unknown;
        const listed = yield* findPostsByAuthor({
          author: account,
          count: recentPosts,
          sortBy: "CREATED",
        }).pipe(answerAs(AuthorPosts), on(call.grant.secret.accessToken), Effect.result);
        if (listed._tag === "Failure")
          return tokenRefused(listed.failure) ? yield* TokenRefused.make() : unknown;
        const since = DateTime.toEpochMillis(DateTime.subtractDuration(call.startedAt, clockSkew));
        const found = (listed.success.elements ?? []).filter(
          (post) =>
            (post.commentary ?? "") === sent &&
            (post.createdAt ?? 0) >= since &&
            (post.lifecycleState ?? "PUBLISHED") === "PUBLISHED",
        );
        const [only, ...others] = found;
        if (only?.id === undefined || others.length > 0) return unknown;
        return {
          _tag: "Live",
          platformPostId: only.id,
          permalink: permalinkOf(only.id),
        } satisfies Outcome;
      });

    /** A change that may have gone through is made again by its run: deleting and editing twice are safe. */
    const changed = (failed: Failed, refused: (failed: Failed) => CallRefusal) =>
      failed._tag === "NoAnswer"
        ? failed.noAnswer.sent === "unsent"
          ? Effect.fail(unanswered(failed.noAnswer))
          : Effect.die(failed.noAnswer)
        : Effect.fail(refused(failed));

    const remove = (change: { readonly grant: Grant; readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!postUrn.test(change.platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        const deleted = yield* deletePost({ postId: change.platformPostId }).pipe(
          on(change.grant.secret.accessToken),
          Effect.result,
        );
        if (deleted._tag === "Success") return { alreadyGone: false };
        const failed = deleted.failure;
        // Only LinkedIn's own 404 says the post is gone; one from something on the way says nothing.
        if (failed._tag === "Answered" && failed.status === 404)
          return failed.own ? { alreadyGone: true } : yield* Unavailable.make({ code: "http404" });
        return yield* changed(failed, (each) => refusalOf(each, "post", now()));
      });

    /** Replaces a post's commentary (`PARTIAL_UPDATE`), its other fields as they are. */
    const edit = (change: {
      readonly grant: Grant;
      readonly platformPostId: string;
      readonly text: string;
    }) =>
      Effect.gen(function* () {
        if (!postUrn.test(change.platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        yield* updatePost({
          postId: change.platformPostId,
          patch: { _set: { commentary: littleTextOf(change.text) } },
        }).pipe(
          on(change.grant.secret.accessToken),
          Effect.catch((failed: Failed) =>
            changed(failed, (each) => refusalOf(each, "post", now())),
          ),
        );
      });

    /** The page's own comment under its post (the Comments API), as the page. A profile takes none, and nothing is reposted. */
    const reply = (call: ReplyCall) =>
      Effect.gen(function* () {
        const account = yield* accountOf(call.grant.secret);
        if (call.kind === "repost" || !isOrganization(account))
          return yield* ContentRefused.make({ code: ownRefusalCodes.partsNotSupported });
        if (!postUrn.test(call.platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        yield* notes.note(call.idempotencyKey, "comment");
        const made = yield* createComment(
          http,
          settings,
          call.grant.secret.accessToken,
          call.platformPostId,
          {
            actor: account,
            object: call.platformPostId,
            message: { text: call.text ?? "" },
          },
        ).pipe(Effect.result);
        if (made._tag === "Failure") {
          const failed = made.failure;
          if (failed._tag === "NoAnswer") return yield* unknownOutcome(failed.noAnswer);
          if (failed._tag === "Unreadable")
            return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
          if (failed.status >= 500)
            return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
          if (failed.status === 401)
            return yield* failed.own ? TokenRefused.make() : Unavailable.make({ code: "http401" });
          // About the page role or the body, never a token to renew.
          if (failed.status === 403)
            return yield* ContentRefused.make({ code: failed.error.code ?? "permissionDenied" });
          return yield* refusalOf(failed, "post", now());
        }
        const given = made.success.commentUrn?.trim() || null;
        const header = made.success.xRestliId?.trim() ?? "";
        const urn =
          given ??
          (header === ""
            ? null
            : header.startsWith("urn:")
              ? header
              : `urn:li:comment:(${call.platformPostId},${header})`);
        if (urn === null)
          return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
        return { _tag: "Live", platformPostId: urn, permalink: null } satisfies Outcome;
      });

    /** Looks the comment up among the post's: the page's own with the text sent, made since the call started; else unknown. */
    const findReply = (call: ReplyCall) =>
      Effect.gen(function* () {
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        const account = yield* accountOf(call.grant.secret);
        if (call.kind === "repost" || !isOrganization(account)) return unknown;
        if (Option.isNone(yield* notes.read(call.idempotencyKey))) return yield* reply(call);
        const answer = yield* commentsPage(
          http,
          settings,
          call.grant.secret.accessToken,
          call.platformPostId,
          { start: 0, count: 100 },
        ).pipe(Effect.option);
        if (Option.isNone(answer) || answer.value.status !== 200) return unknown;
        const since = DateTime.toEpochMillis(DateTime.subtractDuration(call.startedAt, clockSkew));
        const found = Option.getOrElse(
          Option.map(bodyAs(Comments)(answer.value), ({ elements }) => elements),
          () => [],
        ).filter(
          (comment) =>
            comment.actor === account &&
            (comment.message?.text ?? "") === (call.text ?? "") &&
            (comment.created?.time ?? 0) >= since,
        );
        const [only, ...others] = found;
        const urn = only?.commentUrn ?? only?.id;
        if (urn === undefined || others.length > 0) return unknown;
        return { _tag: "Live", platformPostId: urn, permalink: null } satisfies Outcome;
      });

    const adapter: PlatformAdapter & Looks = {
      platform: "linkedin",
      // The composer's lookups: a page a page's post names.
      lookup: yield* linkedinLookup(settings),
      capabilities: {
        server: false,
        threads: false,
        maxMedia: 20,
        lookUp: true,
        // The ways in this server has, the profile's first.
        logins: [
          ...(settings.profiles === null ? [] : (["linkedinProfile"] as const)),
          ...(settings.pages === null ? [] : (["linkedinPage"] as const)),
        ],
      },
      signIn: { _tag: "Redirect", start, complete },
      renew,
      publish,
      resume,
      remove,
      edit,
      reply,
      findReply,
    };
    return adapter;
  });
