import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { RecyclingRuleId } from "peal-domain-publishing/Recycling/RecyclingRule.id";
import type { Variant } from "peal-domain-publishing/Recycling/Variant";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { postsChanged } from "#publishing/atoms.ts";
import { publishingCommand } from "#settings/publishing-command.ts";
import type { Sent } from "#settings/publishing-command.ts";

import { ruleOf, rulesOnShelf } from "./rules.ts";
import type { RecyclingRule, RuleRequest } from "./rules.ts";

// A workspace's recycling rules as the publishing model keeps them: the
// ids of its rules on the workspace's shelf (`Shelf`), ended ones last,
// each read from its card (`RecyclingCard`), and the commands that start,
// pause, resume and stop one. A change reads them and the shelf again
// (`tags:` is the shelf's key); it makes no post at once, as the next
// post of a rule is made when it is due.

/** What reads a workspace's rules again once a change lands. */
export const rulesChanged = (workspaceId: string): readonly string[] => [
  `recycling:${workspaceId}`,
  `tags:${workspaceId}`,
];

/** The workspace's rules, oldest first, those that ended after the others. */
export const workspaceRules = Atom.family((workspaceId: string) => {
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.Shelf.get(WorkspaceId.make(workspaceId), options).pipe(
            Effect.flatMap((shelf) =>
              Effect.forEach(
                rulesOnShelf(shelf),
                (id) =>
                  publishing.RecyclingCard.get(id, options).pipe(
                    Effect.map((card): readonly RecyclingRule[] =>
                      card?._tag === "Kept" ? [ruleOf(id, card)] : []
                    ),
                    Effect.catchTag("RecyclingRuleNotFound", () =>
                      Effect.succeed<readonly RecyclingRule[]>([])
                    )
                  ),
                { concurrency: 6 }
              )
            ),
            Effect.map((found) => ({ items: found.flat() }))
          )
        )
      )
    )
    .pipe(
      Atom.withReactivity([
        ...rulesChanged(workspaceId),
        ...postsChanged(workspaceId),
      ])
    );
});

const ruleCommand = publishingCommand(rulesChanged);

interface OnRule extends Sent {
  readonly ruleId: string;
}

/** Starts repeating a post, under a rule id of the caller's, so a retry is the same rule. */
export const startRule = ruleCommand(
  (
    publishing,
    input: OnRule & RuleRequest & { readonly postId: string },
    options
  ) =>
    publishing.StartRecycling(
      {
        ending: input.ending,
        interval: input.interval,
        postId: PostId.make(input.postId),
        queueId: input.queueId === null ? null : QueueId.make(input.queueId),
        ruleId: RecyclingRuleId.make(input.ruleId),
        variants: input.variants,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Pauses a rule: it makes nothing until it is resumed. */
export const pauseRule = ruleCommand((publishing, input: OnRule, options) =>
  publishing.PauseRecycling(
    { ruleId: RecyclingRuleId.make(input.ruleId) },
    options
  )
);

/**
 * Sets a paused rule going again, or one that ended for a reason a member
 * can put right; other variants when given.
 */
export const resumeRule = ruleCommand(
  (
    publishing,
    input: OnRule & {
      readonly postId: string;
      readonly variants: readonly Variant[] | null;
    },
    options
  ) =>
    publishing.ResumeRecycling(
      {
        postId: PostId.make(input.postId),
        ruleId: RecyclingRuleId.make(input.ruleId),
        variants: input.variants,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Stops a rule for good: the posts it made stay. */
export const stopRule = ruleCommand((publishing, input: OnRule, options) =>
  publishing.StopRecycling(
    { ruleId: RecyclingRuleId.make(input.ruleId) },
    options
  )
);
