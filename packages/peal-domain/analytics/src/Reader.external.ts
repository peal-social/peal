import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SocialAccountMetrics, PostMetrics } from "./Metrics.ts";
import { Platform } from "./Platform.ts";

/**
 * Nothing was read this turn, and nothing is wrong with the post or the
 * account: the platform asked to slow down or did not answer, or the
 * social account's gate did not take the call. The refresh is tried again at the
 * social account's next slot.
 */
export class PutOff extends Domain.Rejection("PutOff", {}) {}

/**
 * Nothing can be read on the account: it left its workspace
 * (`disconnected`); it is turned off, needs reconnecting or lacks the
 * scope that allows reading (`paused`: it may work again later); or Peal
 * reads nothing on its platform (`unsupported`).
 */
export class Unreadable extends Domain.Rejection("Unreadable", {
  reason: Schema.Literals(["disconnected", "paused", "unsupported"]),
}) {}

/**
 * What refreshing one post found: its metrics; that the platform no longer
 * shows it, deleted or not public (`Missing`); or that the read failed in
 * a way that concerns this post alone (`Failed`: an answer Peal cannot
 * decode, an error for this id), so it never holds the social account's others
 * back.
 */
export const PostFound = Schema.Union([
  Schema.TaggedStruct("Counted", { metrics: PostMetrics }),
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Failed", {}),
]);
export type PostFound = typeof PostFound.Type;

/**
 * The platforms, read through the social accounts model's gate. The server
 * implements it with the gate and the platform adapters (on main:
 * `analytics/infrastructure/platforms/`).
 *
 * Its contract:
 * - Every call goes through the social account's gate, one platform call at a
 *   time per social account, in turn with its publishing, the inbox and token
 *   renewals, and with the token the social accounts' store hands out.
 * - Refreshes of one social account that wait in its gate together may be answered
 *   by one platform call, up to what the platform takes in one (25 posts,
 *   YouTube's 50, X's 100): a social account's posts fall due on the same slot,
 *   so the gate coalesces them. The model never depends on it.
 * - Ids only, never content.
 * - A refused token pauses or fails the read and never marks the social account
 *   to reconnect, unless the platform's own JSON error says the token is
 *   refused, which the gate reports to the social accounts model itself.
 */
export class Reader extends Domain.ExternalSystem(
  "Reader",
  {
    /** One post's metrics now. */
    post: {
      args: {
        socialAccountId: SocialAccountId,
        workspaceId: WorkspaceId,
        platform: Platform,
        targetId: PostTargetId,
        platformPostId: Schema.String,
      },
      success: PostFound,
      error: [PutOff, Unreadable],
    },
    /** A social account's counters now, and the days its platform counted lately. */
    socialAccount: {
      args: { socialAccountId: SocialAccountId, workspaceId: WorkspaceId, platform: Platform },
      success: SocialAccountMetrics,
      error: [PutOff, Unreadable],
    },
  },
  { description: "The platforms' metrics, read through each social account's gate." },
) {}
