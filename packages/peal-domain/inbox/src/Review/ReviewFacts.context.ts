import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Standing } from "../Comment/Facts.context.ts";

/**
 * What the reviews' store knows of the review a member's command names, ids
 * and flags only, never what it says or who wrote it: `Unknown` when the
 * store holds no such review; otherwise its workspace and location social account,
 * whether Google still shows it, and whether the social account can reply now.
 */
export const ReviewFactsValue = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    shown: Schema.Boolean,
    replying: Standing,
  }),
]);
export type ReviewFactsValue = typeof ReviewFactsValue.Type;

/** The facts `ReviewLookup` read for the command's review. */
export class ReviewFacts extends Domain.RequestContext<ReviewFacts>()(
  "Peal/Inbox/ReviewFacts",
  ReviewFactsValue,
) {}
