import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelCannotPost } from "./channel-cannot-post.ts";
import { ChannelNotFound } from "./channel-not-found.ts";
import { channelIdParameter } from "./channels.ts";
import { docsLink } from "./docs-link.ts";
import { FieldDescriptionSchema } from "./field-description.ts";
import { Forbidden } from "./forbidden.ts";
import { LookupInputInvalid } from "./lookup-input-invalid.ts";
import { LookupNameSchema } from "./lookup-name.ts";
import { LookupNotFound } from "./lookup-not-found.ts";
import { PlatformRateLimited } from "./platform-rate-limited.ts";
import { PlatformUnreachable } from "./platform-unreachable.ts";
import { PlatformSchema } from "./platform.ts";
import { TikTokAccountSchema } from "./tiktok.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

// What a platform tells about an account that a post's options refer to,
// read from the platform when asked. The server's lookups
// (src/publishing/domain/lookup.ts) are the source; a test keeps the names
// and the input's fields equal.

/** The most items a page holds, whatever the lookup. */
export const maxLookupPageSize = 50;

export const LookupDescriptionSchema = Schema.Struct({
  fills: Schema.Array(Schema.String).annotateKey({
    description:
      "The names of the platform's options whose values the lookup answers.",
  }),
  input: Schema.Array(FieldDescriptionSchema).annotateKey({
    description:
      "The fields the lookup's input takes, each saying whether the lookup needs it.",
  }),
  name: LookupNameSchema.annotateKey({
    description: "The lookup's name, which `channels.lookups.run` takes.",
  }),
  paged: Schema.Boolean.annotateKey({
    description:
      "Whether the answer comes in pages: each names the next page's `cursor` until the last one.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The platform the lookup asks.",
  }),
}).annotate({
  description:
    "A lookup a channel has: its name, the fields its input takes, whether its answer comes in pages, and the options of the platform whose values it answers.",
  identifier: "LookupDescription",
});

export type LookupDescription = typeof LookupDescriptionSchema.Type;

export const LookupInputSchema = Schema.Struct({
  boardId: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^\d+$/u, { expected: "a board id: digits" })
    )
  ).annotateKey({
    description:
      "The id of the Pinterest board whose sections are listed, as `pinterestBoards` answers it: digits. `pinterestBoardSections` needs it.",
  }),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))
  ).annotateKey({
    description:
      "The page to read, as the page before named it in `nextCursor`. 512 characters at most. Left out, the first page.",
  }),
  language: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/u, {
        expected: "a language tag, such as fr or pt-BR",
      })
    )
  ).annotateKey({
    description:
      'The language titles come in, as a BCP 47 tag such as "fr" or "pt-BR".',
  }),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ maximum: maxLookupPageSize, minimum: 1 })
    )
  ).annotateKey({
    description: `How many items a page holds, from 1 to ${String(maxLookupPageSize)}. 25 when left out.`,
  }),
  regionCode: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[A-Z]{2}$/u, {
        expected: "a country as two capital letters, such as US",
      })
    )
  ).annotateKey({
    description:
      'A country, as two capital letters (ISO 3166-1 alpha-2). "US" when left out.',
  }),
  vanityName: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[^\s/?#]{1,100}$/u, {
        expected: "the name in a page's address, without spaces, / ? or #",
      })
    )
  ).annotateKey({
    description:
      "The name in a LinkedIn page's address (linkedin.com/company/<name>): 1 to 100 characters, without spaces, /, ? or #.",
  }),
}).annotate({
  description:
    "What a lookup is asked. Each lookup takes only the fields its description lists, and refuses the others, or an input without a field it needs (LookupInputInvalid).",
  identifier: "LookupInput",
});

export type LookupInput = typeof LookupInputSchema.Type;

export const YouTubeVideoCategorySchema = Schema.Struct({
  id: Schema.String.annotateKey({
    description: "The category's id on YouTube, which `categoryId` takes.",
  }),
  title: Schema.String.annotateKey({
    description: "The category's title, in the language asked for.",
  }),
}).annotate({
  description:
    "A category a YouTube video can be filed under: `categoryId` takes its `id`.",
  identifier: "YouTubeVideoCategory",
});

export const YouTubePlaylistSchema = Schema.Struct({
  id: Schema.String.annotateKey({
    description: "The playlist's id on YouTube.",
  }),
  privacy: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Who can see the playlist, as YouTube says: public, unlisted or private. Null when YouTube does not say.",
  }),
  title: Schema.String.annotateKey({ description: "The playlist's title." }),
}).annotate({
  description: "A playlist of a YouTube channel.",
  identifier: "YouTubePlaylist",
});

export const PinterestBoardSchema = Schema.Struct({
  id: Schema.String.annotateKey({
    description: "The board's id on Pinterest, which `boardId` takes.",
  }),
  name: Schema.String.annotateKey({ description: "The board's name." }),
  privacy: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Who can see the board, as Pinterest says: PUBLIC or PROTECTED. Null when Pinterest does not say.",
  }),
}).annotate({
  description: "A board of a Pinterest account: `boardId` takes its `id`.",
  identifier: "PinterestBoard",
});

export const PinterestBoardSectionSchema = Schema.Struct({
  id: Schema.String.annotateKey({
    description: "The section's id on Pinterest, which `boardSectionId` takes.",
  }),
  name: Schema.String.annotateKey({ description: "The section's name." }),
}).annotate({
  description:
    "A section of a Pinterest board: `boardSectionId` takes its `id`.",
  identifier: "PinterestBoardSection",
});

export const LinkedInOrganizationSchema = Schema.Struct({
  name: Schema.String.annotateKey({
    description: "The page's full name. A mention takes it exactly as it is.",
  }),
  urn: Schema.String.annotateKey({
    description:
      "The page's URN, `urn:li:organization:<id>`, which a mention takes.",
  }),
  vanityName: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The name in the page's address. Null when LinkedIn gives none.",
  }),
}).annotate({
  description:
    "A LinkedIn page a post can name: a mention takes its `name`, as it is, and its `urn`.",
  identifier: "LinkedInOrganization",
});

const page = <Item extends Schema.Top>(item: Item) => ({
  items: Schema.Array(item).annotateKey({
    description: "The items of this page.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Pass it as `cursor` for the next page. Null on the last page.",
  }),
});

/**
 * A page of what a lookup answered, tagged by the lookup's name. A lookup
 * that reads one thing, as `tiktokCreator`, answers it as the only item.
 */
export const LookupResultSchema = Schema.Union([
  Schema.TaggedStruct(
    "youtubeVideoCategories",
    page(YouTubeVideoCategorySchema)
  ),
  Schema.TaggedStruct("youtubePlaylists", page(YouTubePlaylistSchema)),
  Schema.TaggedStruct("tiktokCreator", page(TikTokAccountSchema)),
  Schema.TaggedStruct("pinterestBoards", page(PinterestBoardSchema)),
  Schema.TaggedStruct(
    "pinterestBoardSections",
    page(PinterestBoardSectionSchema)
  ),
  Schema.TaggedStruct(
    "linkedinOrganizations",
    page(LinkedInOrganizationSchema)
  ),
]).annotate({
  description:
    "A page of what a lookup answered, tagged by the lookup's name. A lookup that reads one thing, as `tiktokCreator`, answers it as the only item.",
  identifier: "LookupResult",
});

export type LookupResult = typeof LookupResultSchema.Type;

const channel = { channelId: channelIdParameter };

/** What platforms tell about a channel's account. */
export class LookupsApi extends HttpApiGroup.make("channels.lookups")
  .add(
    HttpApiEndpoint.get("list", "/:channelId/lookups", {
      error: [Forbidden, ChannelNotFound],
      headers: workspaceHeaders,
      params: channel,
      success: Schema.Array(LookupDescriptionSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the lookups the channel has: what its platform tells about the account that a post's options refer to, such as the categories a YouTube video can be filed under or the boards a Pinterest Pin can be saved to. Each says the input it takes and the options it fills. Empty for a platform without lookups. Needs channel:read.",
        externalDocs: docsLink("/developers#lookups", "Lookups"),
        summary: "List a channel's lookups",
      })
    ),
    HttpApiEndpoint.post("run", "/:channelId/lookups/:name", {
      error: [
        Forbidden,
        ChannelNotFound,
        LookupNotFound,
        LookupInputInvalid,
        ChannelCannotPost,
        PlatformUnreachable,
        PlatformRateLimited,
      ],
      headers: workspaceHeaders,
      params: {
        ...channel,
        name: Schema.String.annotate({
          description:
            "The lookup's name, as `channels.lookups.list` answers it.",
        }),
      },
      payload: LookupInputSchema,
      success: LookupResultSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Runs one of the channel's lookups: asks the platform now, with the channel's token, and answers a page of items tagged by the lookup's name. It changes nothing, on Peal or on the platform. A paged lookup names the next page in `nextCursor`, to send back as `cursor`. A name the channel's platform does not have is LookupNotFound; an input the lookup does not take, LookupInputInvalid; a channel turned off or to reconnect, ChannelCannotPost; a platform that did not answer, PlatformUnreachable, and one that asked to slow down, PlatformRateLimited. Needs channel:read.",
        externalDocs: docsLink("/developers#lookups", "Lookups"),
        summary: "Run a channel's lookup",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/channels") {}
