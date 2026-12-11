import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  errorEnvelope,
  SocialAccountNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { notResent } from "./Replay.ts";

// What a social account's platform tells about the account that a post's
// options refer to, read from the platform when asked:
// `/api/v1/social-accounts/:socialAccountId/lookups` and the TikTok
// creator's settings, which TikTok asks a client to show before a post.
// The publishing model's `Lookup` query is the source.

/**
 * The lookups Peal has: a Pinterest account's boards (`pinterestBoards`,
 * whose ids `boardId` takes) and a board's sections
 * (`pinterestBoardSections`, for `boardSectionId`), a YouTube channel's
 * playlists (`youtubePlaylists`) and the categories a video can be filed
 * under (`youtubeVideoCategories`, whose ids `categoryId` takes), the
 * LinkedIn page of a name in its address (`linkedinOrganizations`, which
 * `mentions` take; a page's social account only), and a TikTok creator's
 * settings (`tiktokCreator`, whose audiences `privacyLevel` takes).
 */
export const LookupNameSchema = Schema.Literals([
  "pinterestBoards",
  "pinterestBoardSections",
  "youtubePlaylists",
  "youtubeCaptions",
  "youtubeVideoCategories",
  "linkedinOrganizations",
  "tiktokCreator",
]).annotate({ identifier: "LookupName" });
export type LookupName = typeof LookupNameSchema.Type;

/** The fields a lookup's input may hold. */
export const LookupFieldSchema = Schema.Literals([
  "cursor",
  "boardId",
  "videoId",
  "regionCode",
  "language",
  "vanityName",
]).annotate({
  identifier: "LookupField",
});
export type LookupField = typeof LookupFieldSchema.Type;

/**
 * A lookup a social account has: its name, the fields its input takes
 * (`required` ones it cannot do without), whether its answer comes in
 * pages, and the options of the platform whose values it answers.
 */
export const LookupDescriptionSchema = Schema.Struct({
  name: LookupNameSchema,
  platform: Schema.String,
  input: Schema.Array(Schema.Struct({ field: LookupFieldSchema, required: Schema.Boolean })),
  paged: Schema.Boolean.annotate({
    description: "Its answer names the next page's `cursor` until the last one.",
  }),
  fills: Schema.Array(Schema.String).annotate({
    description: "The names of the platform's options that take its items.",
  }),
}).annotate({ identifier: "LookupDescription" });
export type LookupDescription = typeof LookupDescriptionSchema.Type;

/** Every lookup, by platform: what the list answers for a social account of that platform. */
export const lookupDescriptions: ReadonlyArray<LookupDescription> = [
  {
    name: "pinterestBoards",
    platform: "pinterest",
    input: [{ field: "cursor", required: false }],
    paged: true,
    fills: ["boardId"],
  },
  {
    name: "pinterestBoardSections",
    platform: "pinterest",
    input: [
      { field: "boardId", required: true },
      { field: "cursor", required: false },
    ],
    paged: true,
    fills: ["boardSectionId"],
  },
  {
    name: "youtubePlaylists",
    platform: "youtube",
    input: [{ field: "cursor", required: false }],
    paged: true,
    fills: [],
  },
  {
    name: "youtubeCaptions",
    platform: "youtube",
    input: [{ field: "videoId", required: true }],
    paged: false,
    fills: [],
  },
  {
    name: "youtubeVideoCategories",
    platform: "youtube",
    input: [
      { field: "regionCode", required: false },
      { field: "language", required: false },
    ],
    paged: false,
    fills: ["categoryId"],
  },
  {
    name: "linkedinOrganizations",
    platform: "linkedin",
    input: [{ field: "vanityName", required: true }],
    paged: false,
    fills: ["mentions"],
  },
  { name: "tiktokCreator", platform: "tiktok", input: [], paged: false, fills: ["privacyLevel"] },
];

/** The lookups of a social account: its platform's, and `linkedinOrganizations` on a LinkedIn page's only. */
export const lookupsOf = (
  platform: string,
  login: string | null,
): ReadonlyArray<LookupDescription> =>
  lookupDescriptions.filter(
    (lookup) =>
      lookup.platform === platform &&
      (lookup.name !== "linkedinOrganizations" || login === "linkedinPage"),
  );

/** What a lookup is asked: only the fields its description lists, the required ones among them. */
export const LookupQuerySchema = Schema.Struct({
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).annotate({
      description: "The page to read, as the page before named it in `nextCursor`.",
    }),
  ),
  boardId: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^\d{1,64}$/u, { expected: "a board id: digits" }),
    ).annotate({
      description: "The Pinterest board whose sections are listed, by its id: digits.",
    }),
  ),
  videoId: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u, { expected: "a YouTube video id" }),
    ).annotate({ description: "The YouTube video whose captions are listed, by its video id." }),
  ),
  regionCode: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[A-Z]{2}$/u, { expected: "a country as two capital letters, such as US" }),
    ).annotate({
      description: 'A country, as two capital letters (ISO 3166-1 alpha-2): "US" when left out.',
    }),
  ),
  language: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/u, {
        expected: "a language tag, such as fr or pt-BR",
      }),
    ).annotate({
      description: 'The language titles come in, as a BCP 47 tag such as "fr" or "pt-BR".',
    }),
  ),
  vanityName: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[^\s/?#]{1,100}$/u, {
        expected: "the name in a page's address, without spaces, / ? or #",
      }),
    ).annotate({
      description: "The name in a LinkedIn page's address: linkedin.com/company/<name>.",
    }),
  ),
}).annotate({ identifier: "LookupQuery" });
export type LookupQuery = typeof LookupQuerySchema.Type;

/** A TikTok creator's posting settings, fresh from TikTok, which a client shows before a post as TikTok's guidelines ask. */
export const TikTokCreatorSchema = Schema.Struct({
  avatarUrl: Schema.NullOr(Schema.String),
  nickname: Schema.String,
  username: Schema.String,
  privacyLevels: Schema.Array(Schema.String).annotate({
    description: "The audiences the account offers; none is chosen for the creator.",
  }),
  commentDisabled: Schema.Boolean.annotate({
    description: "Comments are off in the creator's settings: show the box off, greyed.",
  }),
  duetDisabled: Schema.Boolean.annotate({
    description: "Duets are off, as on every private account. Photo posts have none.",
  }),
  stitchDisabled: Schema.Boolean,
  maxVideoDurationMs: Schema.NullOr(Schema.Int).annotate({
    description:
      "The longest video the creator may post, in milliseconds; null when TikTok does not say.",
  }),
}).annotate({ identifier: "TikTokCreator" });

/**
 * Why a creator cannot post now: their posts for the day are spent
 * (`postLimit`), they are banned from posting (`banned`), or this
 * server's app reached its count of creators for the day (`clientLimit`).
 */
export const TikTokBlockSchema = Schema.Literals(["postLimit", "banned", "clientLimit"]).annotate({
  identifier: "TikTokBlock",
});

/** A TikTok social account's creator, as the composer shows them. */
export const TikTokAccountSchema = Schema.Struct({
  posting: Schema.Union([
    Schema.TaggedStruct("ready", { creator: TikTokCreatorSchema }),
    Schema.TaggedStruct("blocked", { reason: TikTokBlockSchema }),
  ]),
  takesPhotos: Schema.Boolean.annotate({
    description:
      "Whether this server can post photos to TikTok, which TikTok takes only from an address verified for the server's app.",
  }),
}).annotate({ identifier: "TikTokAccount" });
export type TikTokAccount = typeof TikTokAccountSchema.Type;

const page = <Item extends Schema.Top>(item: Item) => ({
  items: Schema.Array(item),
  nextCursor: Schema.NullOr(Schema.String).annotate({
    description: "What the next page's `cursor` takes; null on the last page.",
  }),
});

export const PinterestBoardSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  privacy: Schema.NullOr(Schema.String).annotate({
    description: "Who can see it, as Pinterest says; null when it does not.",
  }),
}).annotate({ identifier: "PinterestBoard" });

export const YouTubePlaylistSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  privacy: Schema.NullOr(Schema.String).annotate({
    description:
      "Who can see it, as YouTube says (public, unlisted, private); null when it does not.",
  }),
}).annotate({ identifier: "YouTubePlaylist" });

export const CreateYouTubePlaylistSchema = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(150)).annotate({
    description: "Title of the new YouTube playlist.",
  }),
  description: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(5000)).annotate({
      description: "Optional playlist description.",
    }),
  ),
  privacy: Schema.optionalKey(
    Schema.Literals(["public", "unlisted", "private"]).annotate({
      description: "Playlist visibility (`private` by default).",
    }),
  ),
}).annotate({ identifier: "CreateYouTubePlaylist" });

export const CreatePinterestBoardSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(50)).annotate({
    description: "Name of the new Pinterest board.",
  }),
  description: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(500)).annotate({
      description: "Optional board description.",
    }),
  ),
  privacy: Schema.optionalKey(
    Schema.Literals(["PUBLIC", "SECRET"]).annotate({
      description: "Board visibility (`PUBLIC` by default).",
    }),
  ),
}).annotate({ identifier: "CreatePinterestBoard" });

/** A page of what a lookup answered, tagged by its name. A lookup that reads one thing (`tiktokCreator`) answers it as the only item. */
export const LookupResultSchema = Schema.Union([
  Schema.TaggedStruct("pinterestBoards", page(PinterestBoardSchema)),
  Schema.TaggedStruct(
    "pinterestBoardSections",
    page(
      Schema.Struct({ id: Schema.String, name: Schema.String }).annotate({
        identifier: "PinterestBoardSection",
      }),
    ),
  ),
  Schema.TaggedStruct("youtubePlaylists", page(YouTubePlaylistSchema)),
  Schema.TaggedStruct(
    "youtubeCaptions",
    page(
      Schema.Struct({
        id: Schema.String,
        language: Schema.String,
        name: Schema.String,
        trackKind: Schema.NullOr(Schema.String),
        status: Schema.NullOr(Schema.String),
      }).annotate({ identifier: "YouTubeCaptionTrack" }),
    ),
  ),
  Schema.TaggedStruct(
    "youtubeVideoCategories",
    page(
      Schema.Struct({ id: Schema.String, title: Schema.String }).annotate({
        identifier: "YouTubeVideoCategory",
      }),
    ),
  ),
  Schema.TaggedStruct(
    "linkedinOrganizations",
    page(
      Schema.Struct({
        name: Schema.String.annotate({
          description: "The page's full name: a mention names it so, after `@`.",
        }),
        urn: Schema.String,
        vanityName: Schema.NullOr(Schema.String),
      }).annotate({ identifier: "LinkedInOrganization" }),
    ),
  ),
  Schema.TaggedStruct("tiktokCreator", page(TikTokAccountSchema)),
]).annotate({ identifier: "LookupResult" });
export type LookupResult = typeof LookupResultSchema.Type;

/** The social account's platform has no lookup of this name. */
export class LookupNotFound extends Schema.TaggedError<
  LookupNotFound,
  { readonly brand: unique symbol }
>()(
  "LookupNotFound",
  { ...errorEnvelope },
  {
    httpApiStatus: 404,
    description:
      "The social account's platform has no lookup of this name: list its lookups for those it has.",
  },
) {}

/** The lookup refused its input: a field it does not take or needs, or a value the platform does not have. */
export class LookupInputInvalid extends Schema.TaggedError<
  LookupInputInvalid,
  { readonly brand: unique symbol }
>()(
  "LookupInputInvalid",
  { ...errorEnvelope, field: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 422,
    description:
      "The lookup refused its input: a field it does not take, one it needs left out (`field` names it), or a value the platform does not have for this account (a board of another account).",
  },
) {}

/** The social account is turned off or must be reconnected before its platform is asked. */
export class SocialAccountCannotPost extends Schema.TaggedError<
  SocialAccountCannotPost,
  { readonly brand: unique symbol }
>()(
  "SocialAccountCannotPost",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description:
      "The social account is turned off, or its platform refused its token: reconnect it in the web app.",
  },
) {}

/** The platform did not answer. */
export class PlatformUnreachable extends Schema.TaggedError<
  PlatformUnreachable,
  { readonly brand: unique symbol }
>()(
  "PlatformUnreachable",
  { ...errorEnvelope },
  { httpApiStatus: 502, description: "The platform did not answer: ask again later." },
) {}

/** The platform asked Peal to slow down. */
export class PlatformRateLimited extends Schema.TaggedError<
  PlatformRateLimited,
  { readonly brand: unique symbol }
>()(
  "PlatformRateLimited",
  { ...errorEnvelope },
  {
    httpApiStatus: 429,
    description: "The platform asked to slow down for this account: ask again in a few minutes.",
  },
) {}

const socialAccountId = { socialAccountId: Schema.String };
const platformErrors = [SocialAccountCannotPost, PlatformUnreachable, PlatformRateLimited];

/** What a create on the platform carries: it may have made the object before a failure. */
const platformCreates = notResent(
  "the platform may have created it before the failure, and sending it again could create a second one.",
);

export class LookupsGroup extends HttpApiGroup.make("lookups")
  .add(
    HttpApiEndpoint.get("list", "/:socialAccountId/lookups", {
      headers: workspaceHeaders,
      params: socialAccountId,
      success: Schema.Struct({ items: Schema.Array(LookupDescriptionSchema) }).annotate({
        identifier: "LookupList",
      }),
      error: [...workspaceErrors, SocialAccountNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List a social account's lookups",
        description:
          "Lists the lookups a social account has: what its platform tells about the account that a post's options refer to, such as the boards a Pinterest Pin is saved to or the categories a YouTube video is filed under. Each says the input it takes and the options it fills. Empty for a platform without lookups. Needs social-accounts:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("run", "/:socialAccountId/lookups/:name", {
      headers: workspaceHeaders,
      params: { ...socialAccountId, name: Schema.String },
      query: LookupQuerySchema,
      success: LookupResultSchema,
      error: [
        ...workspaceErrors,
        SocialAccountNotFound,
        LookupNotFound,
        LookupInputInvalid,
        ...platformErrors,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Run a social account's lookup",
        description:
          "Runs one of a social account's lookups: asks the platform now, with the account's token, and answers a page of items tagged by the lookup's name. It changes nothing, on Peal or on the platform. A paged lookup names the next page in `nextCursor`, to send back as `cursor`. A name the account's platform does not have is LookupNotFound; an input the lookup does not take, LookupInputInvalid; an account turned off or to reconnect, SocialAccountCannotPost; a platform that did not answer, PlatformUnreachable, and one that asked to slow down, PlatformRateLimited. Needs post:create.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("tiktokCreator", "/:socialAccountId/tiktok-creator", {
      headers: workspaceHeaders,
      params: socialAccountId,
      success: TikTokAccountSchema,
      error: [...workspaceErrors, SocialAccountNotFound, ...platformErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Read a TikTok creator's settings",
        description:
          "Reads a TikTok social account's creator from TikTok: their nickname, the audiences the account offers, the interactions they turned off and the longest video they may post, or why they cannot post now. TikTok asks a client to show them before a post. A social account that is not TikTok's is SocialAccountNotFound. Needs post:create.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createYouTubePlaylist", "/:socialAccountId/youtube-playlists", {
      headers: commandHeaders,
      params: socialAccountId,
      payload: CreateYouTubePlaylistSchema,
      success: YouTubePlaylistSchema,
      error: [...workspaceErrors, SocialAccountNotFound, LookupInputInvalid, ...platformErrors],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Create a YouTube playlist",
          description:
            "Creates a new playlist on a connected YouTube channel so videos can be filed under it. A social account that is not YouTube's is SocialAccountNotFound. Requires a YouTube token with playlist write permission (`youtube.force-ssl` or `youtube`). Needs post:create.",
        }),
      )
      .annotateMerge(platformCreates),
  )
  .add(
    HttpApiEndpoint.post("createPinterestBoard", "/:socialAccountId/pinterest-boards", {
      headers: commandHeaders,
      params: socialAccountId,
      payload: CreatePinterestBoardSchema,
      success: PinterestBoardSchema,
      error: [...workspaceErrors, SocialAccountNotFound, LookupInputInvalid, ...platformErrors],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Create a Pinterest board",
          description:
            "Creates a new board on a connected Pinterest account so Pins can be saved to it. A social account that is not Pinterest's is SocialAccountNotFound. Needs post:create.",
        }),
      )
      .annotateMerge(platformCreates),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Platform-specific lists that post options refer to, such as Pinterest boards, YouTube playlists, and TikTok creator settings.",
      externalDocs: docsLink("/peal-creative/channels", "Social accounts"),
      override: tagLabel("Lookups"),
    }),
  )
  .prefix("/api/v1/social-accounts") {}
