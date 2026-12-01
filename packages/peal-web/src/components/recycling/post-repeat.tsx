"use client";

import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import { newCommandId } from "#api/atoms.ts";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";
import { workspaceQueues } from "#queues/atoms.ts";
import { startRule, workspaceRules } from "#recycling/atoms.ts";
import { ruleErrorOf } from "#recycling/rule-error.ts";
import { freshRepeat, ruleOfSource, ruleRequestOf } from "#recycling/rules.ts";
import type { RepeatDraft } from "#recycling/rules.ts";

import { RepeatFormView, RepeatsLineView } from "./recycling-views.tsx";
import { useRuleErrorText } from "./rule-error-text.ts";

/** Where a post stands, as the publishing model tags it. */
export type PostStage =
  | "Draft"
  | "PendingApproval"
  | "Scheduled"
  | "Publishing"
  | "Finished"
  | "Cancelled";

// Whether a post can be a rule's source: on its way, or out.
const repeatable = (stage: PostStage) =>
  stage === "Scheduled" || stage === "Publishing" || stage === "Finished";

const RepeatForm = ({
  onClose,
  postId,
  workspaceId,
}: {
  readonly onClose: () => void;
  readonly postId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Recycling");
  const start = useAtomSet(startRule, { mode: "promiseExit" });
  const queues = useAtomValue(workspaceQueues(workspaceId));
  const explain = useRuleErrorText();
  const [draft, setDraft] = useState<RepeatDraft>(freshRepeat);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  // One rule per start: a retry after a lost answer is the same rule.
  const [ruleId, setRuleId] = useState(newCommandId);

  const submit = () => {
    const request = ruleRequestOf(draft);

    if (Option.isNone(request)) {
      setError(t("form.untilRequired"));

      return;
    }

    startTransition(async () => {
      const exit = await start({
        ...request.value,
        postId,
        ruleId,
        workspaceId,
      });

      Option.match(ruleErrorOf(exit), {
        onNone: () => {
          toast.success(t("started"));
          setRuleId(newCommandId());
          onClose();
        },
        onSome: (refused) => {
          setError(explain(refused));
        },
      });
    });
  };

  return (
    <RepeatFormView
      busy={busy}
      draft={draft}
      error={error}
      onCancel={onClose}
      onChange={setDraft}
      onSubmit={submit}
      queues={AsyncResult.isSuccess(queues) ? queues.value : []}
    />
  );
};

/**
 * A post's repeating: the rule that repeats it, with a link to the rules;
 * or, for a member who may schedule, the form that makes it repeat.
 * Nothing while the rules load. A post a rule made does not say which
 * rule made it: the model keeps no link from an occurrence to its rule.
 */
export const PostRepeat = ({
  permissions,
  postId,
  stage,
  workspaceId,
}: {
  readonly permissions: readonly string[];
  readonly postId: string;
  /** Where the post stands (`Written["status"]["_tag"]`). */
  readonly stage: PostStage;
  readonly workspaceId: string;
}) => {
  const workspaceHref = useWorkspaceHref();
  const t = useTranslations("Recycling");
  const rules = useAtomValue(workspaceRules(workspaceId));
  const [open, setOpen] = useState(false);

  if (!AsyncResult.isSuccess(rules)) {
    return null;
  }

  const rule = ruleOfSource(rules.value.items, postId);

  if (rule !== undefined) {
    return (
      <RepeatsLineView
        rule={rule}
        link={
          <Link
            href={workspaceHref(
              workspaceId,
              `/settings/recycling?rule=${rule.id}`
            )}
            className="underline underline-offset-4"
          >
            {t("openRule")}
          </Link>
        }
      />
    );
  }

  if (!repeatable(stage) || !permissions.includes("post:schedule")) {
    return null;
  }

  return open ? (
    <RepeatForm
      onClose={() => {
        setOpen(false);
      }}
      postId={postId}
      workspaceId={workspaceId}
    />
  ) : (
    <div>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t("repeat")}
      </Button>
    </div>
  );
};
