import * as Schema from "effect/Schema";
import { MediaType } from "../Rules/MediaType.ts";
import type { PlatformName } from "../Rules/PlatformName.ts";
import { TikTokPrivacyLevelSchema } from "../Rules/TargetOptions.ts";

// From packages/peal-contract/src/lookups.ts, tiktok.ts and capabilities.ts
// on main: what a platform tells about an account that the composer reads
// before a post, fresh from the platform when asked.

/** The page to read, as the page before named it. */
const Cursor = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512));

/** A Pinterest board's id: digits. */
export const BoardId = Schema.String.check(
  Schema.isPattern(/^\d{1,64}$/u, { expected: "a board id: digits" }),
);

/** A country, as two capital letters (ISO 3166-1 alpha-2). */
export const RegionCode = Schema.String.check(
  Schema.isPattern(/^[A-Z]{2}$/u, { expected: "a country as two capital letters, such as US" }),
);

/** A language, as a BCP 47 tag such as "fr" or "pt-BR". */
export const LanguageTag = Schema.String.check(
  Schema.isPattern(/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/u, {
    expected: "a language tag, such as fr or pt-BR",
  }),
);

/** A YouTube video id (1-64 URL-safe characters). */
export const VideoId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u, { expected: "a YouTube video id" }),
);

/** The name in a LinkedIn page's address: linkedin.com/company/<name>. */
export const VanityName = Schema.String.check(
  Schema.isPattern(/^[^\s/?#]{1,100}$/u, {
    expected: "the name in a page's address, without spaces, / ? or #",
  }),
);

/**
 * What the composer asks of one social account's platform:
 *
 * - `PinterestBoards`: the account's boards, a page at a time (`boardId` takes one's `id`);
 * - `PinterestBoardSections`: a board's sections (`boardSectionId` takes one's `id`);
 * - `YouTubePlaylists`: the channel's playlists, a page at a time;
 * - `YouTubeVideoCategories`: the categories a video can be filed under in
 *   a country (`regionCode`, US when null), titles in `language`
 *   (`categoryId` takes one's `id`);
 * - `LinkedInOrganizations`: the LinkedIn page whose address holds
 *   `vanityName`, for a page's post that names it (`mentions` takes its
 *   `name` and `urn`); a profile's account has none;
 * - `TikTokCreator`: the creator's posting settings, which TikTok asks a
 *   client to show before a post, or why they cannot post now;
 * - `Restrictions`: what the account itself restricts beyond its
 *   platform's rules (`Rules/PostText.ts`), and why it cannot post now.
 */
export const Ask = Schema.Union([
  Schema.TaggedStruct("PinterestBoards", { cursor: Schema.NullOr(Cursor) }),
  Schema.TaggedStruct("PinterestBoardSections", {
    boardId: BoardId,
    cursor: Schema.NullOr(Cursor),
  }),
  Schema.TaggedStruct("YouTubePlaylists", { cursor: Schema.NullOr(Cursor) }),
  Schema.TaggedStruct("YouTubeCaptions", { videoId: VideoId }),
  Schema.TaggedStruct("YouTubeVideoCategories", {
    regionCode: Schema.NullOr(RegionCode),
    language: Schema.NullOr(LanguageTag),
  }),
  Schema.TaggedStruct("LinkedInOrganizations", { vanityName: VanityName }),
  Schema.TaggedStruct("TikTokCreator", {}),
  Schema.TaggedStruct("Restrictions", {}),
]);
export type Ask = typeof Ask.Type;

/** The platform each ask is about; `Restrictions` is every platform's. */
export const platformOfAsk = (ask: Ask): PlatformName | null => {
  switch (ask._tag) {
    case "PinterestBoards":
    case "PinterestBoardSections":
      return "pinterest";
    case "YouTubePlaylists":
    case "YouTubeCaptions":
    case "YouTubeVideoCategories":
      return "youtube";
    case "LinkedInOrganizations":
      return "linkedin";
    case "TikTokCreator":
      return "tiktok";
    case "Restrictions":
      return null;
  }
};

/** A board of a Pinterest account. `privacy` as Pinterest says (PUBLIC, PROTECTED, SECRET); null when it does not. */
export const Board = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  privacy: Schema.NullOr(Schema.String),
});

/** A section of a Pinterest board. */
export const Section = Schema.Struct({ id: Schema.String, name: Schema.String });

/** A playlist of a YouTube channel. `privacy` as YouTube says (public, unlisted, private); null when it does not. */
export const Playlist = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  privacy: Schema.NullOr(Schema.String),
});

/** A category a YouTube video can be filed under. */
export const VideoCategory = Schema.Struct({ id: Schema.String, title: Schema.String });

/** A caption track on a YouTube video. */
export const CaptionTrack = Schema.Struct({
  id: Schema.String,
  language: Schema.String,
  name: Schema.String,
  trackKind: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
});

/** A LinkedIn page a post may name: its full name, exactly as LinkedIn links it, its URN and the name in its address. */
export const Organization = Schema.Struct({
  name: Schema.String,
  urn: Schema.String,
  vanityName: Schema.NullOr(Schema.String),
});

/**
 * A TikTok creator's posting settings, fresh from TikTok: who the post goes
 * out as, the audiences the account offers (no default: the creator picks
 * one), the interactions they turned off, and their longest video in
 * milliseconds (null when TikTok does not say).
 */
export const TikTokCreator = Schema.Struct({
  avatarUrl: Schema.NullOr(Schema.String),
  nickname: Schema.String,
  username: Schema.String,
  privacyLevels: Schema.Array(TikTokPrivacyLevelSchema),
  commentDisabled: Schema.Boolean,
  duetDisabled: Schema.Boolean,
  stitchDisabled: Schema.Boolean,
  maxVideoDurationMs: Schema.NullOr(Schema.Int),
});

/**
 * Why a TikTok creator cannot post now: their posts for the day are spent
 * (`postLimit`), they are banned from posting (`banned`), or the server's
 * app reached its count of creators for the day (`clientLimit`).
 */
export const TikTokBlock = Schema.Literals(["postLimit", "banned", "clientLimit"]);

/**
 * What one account restricts beyond its platform's rules: the values an
 * option may take there, an option fixed, the longest video, file types
 * refused, an option or later parts that need the account reconnected
 * with more scopes.
 */
export const Restriction = Schema.Union([
  Schema.TaggedStruct("OptionValues", {
    field: Schema.String,
    values: Schema.Array(Schema.String),
  }),
  Schema.TaggedStruct("OptionFixed", { field: Schema.String, value: Schema.Boolean }),
  Schema.TaggedStruct("VideoDuration", { maximumMs: Schema.Int }),
  Schema.TaggedStruct("MediaTypesRefused", { types: Schema.Array(MediaType) }),
  Schema.TaggedStruct("OptionNeedsReconnect", { field: Schema.String }),
  Schema.TaggedStruct("PartsNeedReconnect", {}),
]);
export type Restriction = typeof Restriction.Type;

/** What the platform answered, one member per ask. */
export const Answer = Schema.Union([
  Schema.TaggedStruct("PinterestBoards", {
    boards: Schema.Array(Board),
    cursor: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("PinterestBoardSections", {
    sections: Schema.Array(Section),
    cursor: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("YouTubePlaylists", {
    playlists: Schema.Array(Playlist),
    cursor: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("YouTubeCaptions", { captions: Schema.Array(CaptionTrack) }),
  Schema.TaggedStruct("YouTubeVideoCategories", { categories: Schema.Array(VideoCategory) }),
  // None when LinkedIn has no page of that name.
  Schema.TaggedStruct("LinkedInOrganizations", { organizations: Schema.Array(Organization) }),
  Schema.TaggedStruct("TikTokCreator", {
    posting: Schema.Union([
      Schema.TaggedStruct("Ready", { creator: TikTokCreator }),
      Schema.TaggedStruct("Blocked", { reason: TikTokBlock }),
    ]),
    // Whether this server can post photos to TikTok, which TikTok takes only from an address verified for its app.
    takesPhotos: Schema.Boolean,
  }),
  Schema.TaggedStruct("Restrictions", {
    restrictions: Schema.Array(Restriction),
    blocked: Schema.NullOr(TikTokBlock),
  }),
]);
export type Answer = typeof Answer.Type;
