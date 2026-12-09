import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  InvalidCursor,
  InvalidRequest,
  MentionNotFound,
  MentionReplyUnavailable,
  PlatformNotSupported,
  ReplyEmpty,
  ReplyTooLong,
  SocialAccountNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { nextCursor, pageQuery } from "./Page.ts";
import { notResent } from "./Replay.ts";

// Public brand mentions and tags inbox (`/api/v1/inbox/mentions`): list
// Instagram, Facebook Page, and LinkedIn Organization Page mentions and reply
// to them directly.

/** Default page size for mentions lists. */
export const defaultMentionPageSize = 30;
/** Maximum page size for mentions lists. */
export const maxMentionPageSize = 100;
/** Maximum UTF-8 byte length for a mention reply. */
export const maxMentionReplyBytes = 2_200;

export const MentionPlatformSchema = Schema.Literals([
  "instagram",
  "facebook",
  "linkedin",
]).annotate({
  identifier: "MentionPlatform",
  description: "Platform a public mention came from: `instagram`, `facebook`, or `linkedin`.",
});

export const MentionKindSchema = Schema.Literals(["media", "comment", "post", "share"]).annotate({
  identifier: "MentionKind",
  description: "Surface where the mention occurred: `media`, `comment`, `post`, or `share`.",
});

export const MentionAuthorSchema = Schema.Struct({
  platformId: Schema.String.annotate({ description: "Platform-assigned author identifier." }),
  handle: Schema.String.annotate({
    description: "Public handle (with leading `@` where the platform exposes handles).",
  }),
  displayName: Schema.NullOr(Schema.String).annotate({
    description: "Public display name, or null when unavailable.",
  }),
}).annotate({
  identifier: "MentionAuthor",
  description: "Public author who mentioned or tagged the connected social account.",
});

export const MentionSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "URL-safe mention identifier for Peal API routes." }),
  platformMentionId: Schema.String.annotate({
    description: "The mention's raw identifier on the platform.",
  }),
  socialAccountId: Schema.String.annotate({
    description: "The connected social account that was mentioned or tagged.",
  }),
  platform: MentionPlatformSchema.annotateKey({
    description: "The platform the mention came from (`instagram`, `facebook`, or `linkedin`).",
  }),
  kind: MentionKindSchema.annotateKey({
    description: "Where the mention occurred (`media`, `comment`, `post`, or `share`).",
  }),
  mediaId: Schema.NullOr(Schema.String).annotate({
    description: "Platform media, post, or share identifier associated with the mention.",
  }),
  commentId: Schema.NullOr(Schema.String).annotate({
    description:
      "Platform comment identifier when the mention happened inside a comment; null otherwise.",
  }),
  author: Schema.NullOr(MentionAuthorSchema).annotate({
    description: "Public author metadata when exposed by the platform; null otherwise.",
  }),
  text: Schema.String.annotate({
    description: "Caption, post body, or comment text (empty when the platform only provides IDs).",
  }),
  permalink: Schema.NullOr(Schema.String).annotate({
    description: "Permalink to the mentioning post or media, if available.",
  }),
  mentionedAt: Schema.DateTimeUtc.annotate({
    description: "When the mention occurred on the platform.",
  }),
  receivedAt: Schema.DateTimeUtc.annotate({ description: "When Peal first recorded the mention." }),
  repliedAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When Peal sent a reply to this mention; null if not yet replied via Peal.",
  }),
  lastReplyId: Schema.NullOr(Schema.String).annotate({
    description:
      "Platform reply identifier of the most recent reply sent through Peal; null if none.",
  }),
}).annotate({
  identifier: "Mention",
  description:
    "A public brand mention or tag on Instagram, Facebook Pages, or LinkedIn Organization Pages.",
});

export const MentionListResponseSchema = Schema.Struct({
  items: Schema.Array(MentionSchema).annotateKey({
    description: "Mentions in reverse chronological order (`mentionedAt` descending).",
  }),
  nextCursor,
}).annotate({
  identifier: "MentionListResponse",
  description:
    "One page of public mentions across connected Instagram, Facebook, and LinkedIn accounts.",
});

export const MentionListQuerySchema = Schema.Struct({
  ...pageQuery(maxMentionPageSize),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({ description: "Filter to mentions of one connected social account." }),
  ),
  platform: MentionPlatformSchema.pipe(Schema.optionalKey).annotateKey({
    description: "Filter by platform (`instagram`, `facebook`, or `linkedin`).",
  }),
  kind: MentionKindSchema.pipe(Schema.optionalKey).annotateKey({
    description: "Filter by mention surface (`media`, `comment`, `post`, or `share`).",
  }),
  replied: Schema.Literals(["true", "false"]).pipe(Schema.optionalKey).annotateKey({
    description:
      "Filter to mentions that have (`true`) or have not (`false`) been replied to via Peal.",
  }),
  refresh: Schema.Literals(["true", "false"]).pipe(Schema.optionalKey).annotateKey({
    description:
      "When `true`, refreshes mentions live from connected Instagram, Facebook, and LinkedIn accounts before returning the page.",
  }),
});

export const ReplyToMentionBodySchema = Schema.Struct({
  mentionId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Public Peal mention identifier returned by `GET /api/v1/inbox/mentions`. Provide either `mentionId` or `socialAccountId` with `mediaId` / `commentId`.",
    }),
  ),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Connected social account identifier when replying by raw platform IDs instead of a stored `mentionId`.",
    }),
  ),
  mediaId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Platform media, post, or share identifier to reply to (required for Instagram mentions).",
    }),
  ),
  commentId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Platform comment identifier to reply to when the mention occurred inside a comment.",
    }),
  ),
  /** Public reply text to publish under the mention. */
  text: Schema.String.annotateKey({
    description: "Public reply text to publish under the mention.",
  }),
}).annotate({
  identifier: "ReplyToMentionBody",
  description:
    "Reply to a public mention on Instagram, Facebook Pages, or LinkedIn Organization Pages.",
});

export const MentionReplyResponseSchema = Schema.Struct({
  mentionId: Schema.NullOr(Schema.String).annotate({
    description: "Public Peal mention identifier if replying to a stored mention; null otherwise.",
  }),
  socialAccountId: Schema.String.annotate({
    description: "Connected social account that published the reply.",
  }),
  platform: MentionPlatformSchema.annotateKey({
    description: "Platform the reply was published on.",
  }),
  replyId: Schema.String.annotate({
    description: "Platform-assigned reply or comment identifier.",
  }),
  permalink: Schema.NullOr(Schema.String).annotate({
    description: "Permalink to the published reply when returned by the platform; null otherwise.",
  }),
}).annotate({
  identifier: "MentionReplyResponse",
  description: "Confirmation that a public reply to a mention was published on the platform.",
});

/**
 * The mentions inbox group (`/api/v1/inbox/mentions`).
 *
 * Unites Instagram media/comment mentions, Facebook Page tags, and LinkedIn
 * Organization Page share/comment mentions under one consistent API.
 */
export class MentionsGroup extends HttpApiGroup.make("mentions")
  .add(
    HttpApiEndpoint.get("list", "/api/v1/inbox/mentions", {
      headers: workspaceHeaders,
      query: MentionListQuerySchema,
      success: MentionListResponseSchema,
      error: [InvalidCursor, SocialAccountNotFound, PlatformNotSupported, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List inbox mentions",
        description:
          "Returns a cursor-paginated list of public brand mentions and tags across connected Instagram, Facebook Page, and LinkedIn Organization Page accounts. Pass `refresh=true` to pull fresh mentions from the platforms first. Reading mentions never meters outbound messages.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("reply", "/api/v1/inbox/mentions/reply", {
      headers: commandHeaders,
      payload: ReplyToMentionBodySchema,
      success: MentionReplyResponseSchema,
      error: [
        MentionNotFound,
        SocialAccountNotFound,
        PlatformNotSupported,
        InvalidRequest,
        ReplyEmpty,
        ReplyTooLong,
        MentionReplyUnavailable,
        ...workspaceErrors,
      ],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Reply to an inbox mention",
          description:
            "Publishes a public reply to a brand mention on Instagram, Facebook Pages, or LinkedIn Organization Pages. Supply either a stored `mentionId` or an explicit `socialAccountId` with `mediaId`/`commentId`. Returns `400 PlatformNotSupported` on unsupported platforms.",
        }),
      )
      .annotateMerge(
        notResent(
          "the platform may have published the reply before the failure, and sending it again could publish it twice.",
        ),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "List and reply to public brand mentions and tags across Instagram, Facebook Pages, and LinkedIn Organization Pages.",
      externalDocs: docsLink("/peal-api/inbox#reviews-mentions", "Mentions inbox reference"),
      override: tagLabel("Mentions"),
    }),
  ) {}
