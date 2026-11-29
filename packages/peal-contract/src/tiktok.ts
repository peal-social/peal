import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelCannotPost } from "./channel-cannot-post.ts";
import { ChannelNotFound } from "./channel-not-found.ts";
import { Forbidden } from "./forbidden.ts";
import { PlatformRateLimited } from "./platform-rate-limited.ts";
import { PlatformUnreachable } from "./platform-unreachable.ts";
import { TikTokPrivacyLevelSchema } from "./target-options.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

export const TikTokCreatorSchema = Schema.Struct({
  avatarUrl: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The address of the creator's avatar on TikTok. Null when TikTok gives none.",
  }),
  commentDisabled: Schema.Boolean.annotateKey({
    description:
      "Whether comments are off in the creator's settings: show the box off, greyed.",
  }),
  duetDisabled: Schema.Boolean.annotateKey({
    description:
      "Whether Duets are off, as on every private account. Photo posts have none.",
  }),
  maxVideoDurationMs: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The longest video the creator may post, in milliseconds. Null when TikTok does not say.",
  }),
  nickname: Schema.String.annotateKey({
    description: "The creator's nickname, which the post goes out as.",
  }),
  privacyLevels: Schema.Array(TikTokPrivacyLevelSchema).annotateKey({
    description:
      "The audiences the account offers. There is no default: the creator picks one.",
  }),
  stitchDisabled: Schema.Boolean.annotateKey({
    description:
      "Whether Stitches are off, as on every private account. Photo posts have none.",
  }),
  username: Schema.String.annotateKey({
    description: "The creator's username on TikTok.",
  }),
}).annotate({
  description:
    "A TikTok creator's posting settings, fresh from TikTok, which a client shows before a post as TikTok's content sharing guidelines ask.",
  identifier: "TikTokCreator",
});

export type TikTokCreator = typeof TikTokCreatorSchema.Type;

export const TikTokBlockSchema = Schema.Literals([
  "postLimit",
  "banned",
  "clientLimit",
]).annotate({
  description:
    "Why a creator cannot post now. `postLimit`: their posts for the day are spent; `banned`: they are banned from posting; `clientLimit`: this server's app reached its count of creators for the day.",
  identifier: "TikTokBlock",
});

export type TikTokBlock = typeof TikTokBlockSchema.Type;

export const TikTokAccountSchema = Schema.Struct({
  posting: Schema.Union([
    Schema.TaggedStruct("ready", {
      creator: TikTokCreatorSchema.annotateKey({
        description: "The creator's posting settings.",
      }),
    }),
    Schema.TaggedStruct("blocked", {
      reason: TikTokBlockSchema.annotateKey({
        description: "Why the creator cannot post now.",
      }),
    }),
  ]).annotateKey({
    description:
      "Whether the creator can post now: `ready` with their settings, or `blocked` with the reason.",
  }),
  takesPhotos: Schema.Boolean.annotateKey({
    description:
      "Whether this server can post photos to TikTok, which TikTok takes only from an address verified for the server's app.",
  }),
}).annotate({
  description: "A TikTok channel's creator, as the composer shows them.",
  identifier: "TikTokAccount",
});

export type TikTokAccount = typeof TikTokAccountSchema.Type;

/** What TikTok channels tell about posting on them. */
export class TikTokApi extends HttpApiGroup.make("channels.tiktokCreator")
  .add(
    HttpApiEndpoint.get("get", "/:channelId/tiktok-creator", {
      error: [
        Forbidden,
        ChannelNotFound,
        ChannelCannotPost,
        PlatformUnreachable,
        PlatformRateLimited,
      ],
      headers: workspaceHeaders,
      params: {
        channelId: Schema.String.annotate({
          description: "The id of the TikTok channel.",
          format: "uuid",
        }),
      },
      success: TikTokAccountSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Reads a TikTok channel's creator from TikTok: their nickname, the audiences the account offers, the interactions they turned off and the longest video they may post, or why they cannot post now. A channel the workspace does not have, or that is not TikTok's, is ChannelNotFound; a channel turned off, or whose account must be reconnected (TikTok refused its credential, or it lacks a permission), ChannelCannotPost; TikTok not answering, or refusing the read, PlatformUnreachable; TikTok asking to slow down, PlatformRateLimited. Needs post:create.",
        summary: "Read a TikTok channel's creator",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/channels") {}
