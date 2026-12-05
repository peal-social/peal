import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Standing } from "../Comment/Facts.context.ts";
import { Platform } from "../Platform.ts";

/**
 * What the collector and the inbox know of the conversation a member's
 * command names, ids and flags only, never what it says or who is in it:
 * `Unknown` when the store holds no such conversation; otherwise its
 * workspace, social account and platform, whether the social account can send now
 * (`sending`: its scopes, the platform, this server's switch), the most
 * characters the platform takes in a message, when one of the others last
 * wrote (what opens Meta's window), whether the social account's messages are on
 * in the workspace, and the applications the workspace allowed.
 */
export const ConversationFactsValue = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    platform: Platform,
    sending: Standing,
    maxLength: Schema.NullOr(Schema.Int),
    lastFromOthersAt: Schema.NullOr(Schema.DateTimeUtc),
    messagesOn: Schema.Boolean,
    applications: Schema.Array(Schema.String),
    /** Whether the server holds Meta's Human Agent feature (`PEAL_META_HUMAN_AGENT`): a person's own late answer may go out tagged. */
    humanAgent: Schema.Boolean,
    /** Consecutive outbound messages recorded in the store since `lastFromOthersAt` (enforces TikTok's 10-message cap). */
    outboundSinceLastInbound: Schema.optionalKey(Schema.Int),
  }),
]);
export type ConversationFactsValue = typeof ConversationFactsValue.Type;

/** The facts `ConversationLookup` read for the command's conversation. */
export class ConversationFacts extends Domain.RequestContext<ConversationFacts>()(
  "Peal/Inbox/ConversationFacts",
  ConversationFactsValue,
) {}
