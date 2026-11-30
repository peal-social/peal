import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";

/**
 * Whether the account can do something on the platform now: `available`;
 * `reconnect` when a sign-in that grants the scope would make it so; or
 * `unsupported` on this server or platform.
 */
export const Standing = Schema.Literals(["available", "reconnect", "unsupported"]);
export type Standing = typeof Standing.Type;

/**
 * What the collector knows of the comment a member's command names, ids
 * and flags only, never what it says or who wrote it: `Unknown` when the
 * store holds no such comment; otherwise its workspace, account, thread and
 * platform, whether the platform still shows it, whether the account can
 * reply now (its scopes and this server's switches), and the most
 * characters the platform takes in a reply (null: no limit of its own).
 */
export const CommentFacts = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    accountId: ChannelId,
    threadId: ThreadId,
    platform: Platform,
    shown: Schema.Boolean,
    replying: Standing,
    maxLength: Schema.NullOr(Schema.Int),
  }),
]);
export type CommentFacts = typeof CommentFacts.Type;

/** The facts `Lookup` read for the command's comment. `decide` reads them as it reads the actor. */
export class Facts extends Domain.RequestContext<Facts>()("Peal/Inbox/Facts", CommentFacts) {}
