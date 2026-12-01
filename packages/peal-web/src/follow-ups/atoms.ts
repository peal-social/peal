import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { FollowUpRuleId } from "peal-domain-publishing/FollowUps/FollowUpRule.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { postsChanged } from "#publishing/atoms.ts";
import { publishingCommand } from "#settings/publishing-command.ts";
import type { Sent } from "#settings/publishing-command.ts";

import { ruleOf, rulesOnShelf } from "./rules.ts";
import type { FollowUpRequest, FollowUpRule, Reached } from "./rules.ts";

// A workspace's follow-up rules as the publishing model keeps them: the
// ids of its rules on the workspace's shelf (`Shelf`), ended ones last,
// each read from its details (`RuleDetails`), and the commands that start,
// pause, resume, approve and stop one. A change reads them and the shelf
// again (`tags:` is the shelf's key); what a rule sends goes later.

/** What reads a workspace's rules again once a change lands. */
export const followUpsChanged = (workspaceId: string): readonly string[] => [
  `follow-ups:${workspaceId}`,
  `tags:${workspaceId}`,
];

/** The workspace's rules, oldest first, those that ended after the others. */
export const workspaceFollowUps = Atom.family((workspaceId: string) => {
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
                  publishing.RuleDetails.get(id, options).pipe(
                    Effect.map((state): readonly FollowUpRule[] =>
                      state?._tag === "Kept" ? [ruleOf(id, state)] : []
                    ),
                    Effect.catchTag("FollowUpRuleNotFound", () =>
                      Effect.succeed<readonly FollowUpRule[]>([])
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
        ...followUpsChanged(workspaceId),
        ...postsChanged(workspaceId),
      ])
    );
});

const ruleCommand = publishingCommand(followUpsChanged);

interface OnRule extends Sent {
  readonly ruleId: string;
}

/** Starts following a post up, under a rule id of the caller's, so a retry is the same rule. */
export const startFollowUp = ruleCommand(
  (
    publishing,
    input: OnRule & FollowUpRequest & { readonly postId: string },
    options
  ) =>
    publishing.StartFollowUpRule(
      {
        comment: input.comment,
        repost: input.repost,
        ruleId: FollowUpRuleId.make(input.ruleId),
        scope: { _tag: "Post", postId: PostId.make(input.postId) },
        trigger: input.trigger,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Pauses a rule: it arms nothing more until it is resumed. */
export const pauseFollowUp = ruleCommand((publishing, input: OnRule, options) =>
  publishing.PauseFollowUpRule(
    { ruleId: FollowUpRuleId.make(input.ruleId) },
    options
  )
);

/** Sets a paused rule going again. */
export const resumeFollowUp = ruleCommand(
  (publishing, input: OnRule, options) =>
    publishing.ResumeFollowUpRule(
      { ruleId: FollowUpRuleId.make(input.ruleId) },
      options
    )
);

/** Approves what a rule sends, where the workspace holds its starter's posts. */
export const approveFollowUp = ruleCommand(
  (publishing, input: OnRule, options) =>
    publishing.ApproveFollowUpRule(
      { ruleId: FollowUpRuleId.make(input.ruleId) },
      options
    )
);

/**
 * Where a rule acts: each account it reaches, with whether its comment and
 * its repost go out there (the model's `RuleReach`), keyed
 * `<workspaceId> <ruleId>`.
 */
export const ruleReach = Atom.family((key: string) => {
  const [workspaceId = "", ruleId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.RuleReach(
            { ruleId: FollowUpRuleId.make(ruleId) },
            inWorkspace(workspaceId)
          )
        ),
        Effect.map((answer): readonly Reached[] => answer.accounts)
      )
    )
    .pipe(Atom.withReactivity(followUpsChanged(workspaceId)));
});

/** Stops a rule for good: what it is waiting to send is given up. */
export const stopFollowUp = ruleCommand((publishing, input: OnRule, options) =>
  publishing.StopFollowUpRule(
    { ruleId: FollowUpRuleId.make(input.ruleId) },
    options
  )
);
