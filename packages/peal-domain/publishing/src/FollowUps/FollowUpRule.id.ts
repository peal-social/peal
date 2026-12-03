import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Scope } from "./Terms.ts";

/** A follow-up rule, as its caller names it. */
export const FollowUpRuleId = Schema.String.pipe(Schema.brand("FollowUpRuleId"));
export type FollowUpRuleId = typeof FollowUpRuleId.Type;

/**
 * What a rule follows, `<workspaceId>/post:<postId>` or
 * `<workspaceId>/social-account:<socialAccountId>`: the value kept to one non-ended rule.
 */
export const ScopeKey = Schema.String.pipe(Schema.brand("ScopeKey"));
export type ScopeKey = typeof ScopeKey.Type;

export const scopeKeyOf = (workspaceId: WorkspaceId, scope: Scope): ScopeKey =>
  ScopeKey.make(
    scope._tag === "Post"
      ? `${workspaceId}/post:${scope.postId}`
      : `${workspaceId}/social-account:${scope.socialAccountId}`,
  );
