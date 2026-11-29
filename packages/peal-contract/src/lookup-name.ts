import { Schema } from "effect";

// The server's list (src/publishing/domain/lookup.ts) is the source; a test
// keeps the two equal.
export const LookupNameSchema = Schema.Literals([
  "youtubeVideoCategories",
  "youtubePlaylists",
  "tiktokCreator",
  "pinterestBoards",
  "pinterestBoardSections",
  "linkedinOrganizations",
]).annotate({
  description:
    "A lookup Peal has. `youtubeVideoCategories`: YouTube's video categories for a region, whose ids `categoryId` takes. `youtubePlaylists`: a YouTube channel's playlists. `tiktokCreator`: a TikTok channel's creator, whose audiences `privacyLevel` takes. `pinterestBoards`: a Pinterest account's boards, whose ids `boardId` takes. `pinterestBoardSections`: a board's sections, for `boardSectionId`. `linkedinOrganizations`: the LinkedIn page of a vanity name, which `mentions` take, on company page channels only.",
  identifier: "LookupName",
});

export type LookupName = typeof LookupNameSchema.Type;
