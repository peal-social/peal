import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Standing } from "../Comment/Facts.context.ts";
import { Platform } from "../Platform.ts";

/**
 * What the server knows of the thread a member's command names: its workspace,
 * social account, platform, whether the account can post a top-level comment
 * now, and the platform's reply length limit.
 */
export const ThreadFactsState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    platform: Platform,
    commenting: Standing,
    /** Whether the social account can like or unlike posts now, where its platform lets it. */
    liking: Schema.optionalKey(Standing),
    maxLength: Schema.NullOr(Schema.Int),
  }),
]);
export type ThreadFactsState = typeof ThreadFactsState.Type;

/** The facts `ThreadLookup` read for the command's thread. */
export class ThreadFacts extends Domain.RequestContext<ThreadFacts>()(
  "Peal/Inbox/ThreadFacts",
  ThreadFactsState,
) {}
