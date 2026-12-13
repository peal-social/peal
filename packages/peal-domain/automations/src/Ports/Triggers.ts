import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { FactRecord } from "../Evaluator.ts";
import type { EventTriggerName } from "../RuleSpec.ts";

/** Candidate published post with its latest performance metrics for scheduled checks. */
export interface CandidatePost {
  readonly postId: string;
  readonly socialAccountId: string;
  readonly platform: string;
  readonly publishedAt: string;
  readonly metrics: {
    readonly likes: number;
    readonly comments: number;
    readonly shares: number;
    readonly impressions: number;
    readonly reach: number;
    readonly engagementRate: number;
  };
}

/**
 * Trigger read port: resolves candidate posts for scheduled checks,
 * checks comment-to-DM priority, and provides anonymized sample events.
 */
export class Triggers extends Context.Service<
  Triggers,
  {
    readonly listCandidatePosts: (args: {
      readonly workspaceId: WorkspaceId;
      readonly publishedSinceIso: string;
      readonly socialAccountIds?: ReadonlyArray<string>;
      readonly platforms?: ReadonlyArray<string>;
    }) => Effect.Effect<ReadonlyArray<CandidatePost>>;
    readonly hasCommentAutomationPriority: (args: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: string;
      readonly postId: string | null;
      readonly text: string;
    }) => Effect.Effect<boolean>;
    readonly recentSampleFacts: (args: {
      readonly workspaceId: WorkspaceId;
      readonly event: EventTriggerName;
    }) => Effect.Effect<FactRecord | null>;
  }
>()("Peal/Automations/Triggers") {}

/** Empty Triggers port for stories and unit tests. */
export const EmptyTriggers = Layer.succeed(
  Triggers,
  Triggers.of({
    listCandidatePosts: () => Effect.succeed([]),
    hasCommentAutomationPriority: () => Effect.succeed(false),
    recentSampleFacts: () => Effect.succeed(null),
  }),
);
