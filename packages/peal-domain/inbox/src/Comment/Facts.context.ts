import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";

/**
 * Whether the social account can do something on the platform now: `available`;
 * `reconnect` when a sign-in that grants the scope would make it so; or
 * `unsupported` on this server or platform.
 */
export const Standing = Schema.Literals(["available", "reconnect", "unsupported"]);
export type Standing = typeof Standing.Type;

/**
 * What the collector knows of the comment a member's command names, ids
 * and flags only, never what it says or who wrote it: `Unknown` when the
 * store holds no such comment; otherwise its workspace, social account, thread and
 * platform, whether the platform still shows it, whether the social account can
 * reply now (its scopes and this server's switches), and the most
 * characters the platform takes in a reply (null: no limit of its own).
 *
 * For a private reply to the comment's author: when the comment was
 * written (Meta's seven days count from it), whether the social account wrote
 * it, whether the social account can send one now (`privateReplying`),
 * whether its messages are turned on in the comment's workspace, and the
 * applications the workspace allowed to send messages (client ids).
 */
export const CommentFacts = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    threadId: ThreadId,
    platform: Platform,
    shown: Schema.Boolean,
    replying: Standing,
    /** Whether the social account can hide or delete comments now, where its platform lets it. */
    moderating: Standing,
    /** Whether the social account can like or unlike comments now, where its platform lets it. */
    liking: Schema.optionalKey(Standing),
    maxLength: Schema.NullOr(Schema.Int),
    writtenAt: Schema.DateTimeUtc,
    fromSocialAccount: Schema.Boolean,
    privateReplying: Standing,
    messagesOn: Schema.Boolean,
    applications: Schema.Array(Schema.String),
  }),
]);
export type CommentFacts = typeof CommentFacts.Type;

/** The facts `Lookup` read for the command's comment. `decide` reads them as it reads the actor. */
export class Facts extends Domain.RequestContext<Facts>()("Peal/Inbox/Facts", CommentFacts) {}
