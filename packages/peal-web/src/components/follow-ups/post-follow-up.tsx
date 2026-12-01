"use client";

import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { Target } from "peal-domain-publishing/Post/Target";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import { newCommandId } from "#api/atoms.ts";
import type { PostStage } from "#components/recycling/post-repeat.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { startFollowUp, workspaceFollowUps } from "#follow-ups/atoms.ts";
import { followUpErrorOf } from "#follow-ups/follow-up-error.ts";
import {
  followUpOfferOn,
  followUpRequestOf,
  freshFollowUp,
  ruleOfPost,
} from "#follow-ups/rules.ts";
import type { FollowUpDraft, FollowUpOffer } from "#follow-ups/rules.ts";
import { Link } from "#i18n/navigation.ts";

import { useFollowUpErrorText } from "./follow-up-error-text.ts";
import { FollowUpFormView, FollowsUpLineView } from "./follow-up-views.tsx";

// Whether a post can be followed up: on its way, or out.
const followable = (stage: PostStage) =>
  stage === "Scheduled" ||
  stage === "PendingApproval" ||
  stage === "Publishing" ||
  stage === "Finished";

const FollowUpForm = ({
  offer,
  onClose,
  postId,
  workspaceId,
}: {
  readonly offer: Exclude<FollowUpOffer, "none">;
  readonly onClose: () => void;
  readonly postId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("FollowUps");
  const start = useAtomSet(startFollowUp, { mode: "promiseExit" });
  const explain = useFollowUpErrorText();
  const [draft, setDraft] = useState<FollowUpDraft>(freshFollowUp);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  // One rule per start: a retry after a lost answer is the same rule.
  const [ruleId, setRuleId] = useState(newCommandId);

  const submit = () => {
    const request = followUpRequestOf(draft);

    if (request === "likes" || request === "nothing") {
      setError(
        request === "likes"
          ? t("form.likesInvalid")
          : t("form.nothing", { offered: offer })
      );

      return;
    }

    if (Option.isNone(request)) {
      return;
    }

    startTransition(async () => {
      const exit = await start({
        ...request.value,
        postId,
        ruleId,
        workspaceId,
      });

      Option.match(followUpErrorOf(exit), {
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
    <FollowUpFormView
      busy={busy}
      draft={draft}
      error={error}
      offer={offer}
      onCancel={onClose}
      onChange={setDraft}
      onSubmit={submit}
    />
  );
};

/**
 * A post's follow-up: the rule that follows it up, with a link to the
 * rules; or, for a member who may schedule, the form that starts one,
 * while a target of the post is on its way or live, with what its
 * platforms carry (`followUpOfferOn`).
 * Nothing while the rules load.
 */
export const PostFollowUp = ({
  permissions,
  platformOf,
  postId,
  stage,
  targets,
  workspaceId,
}: {
  /** A social account's platform, where the page knows it: what the form offers follows. */
  readonly platformOf: (socialAccountId: string) => string | undefined;
  readonly permissions: readonly string[];
  readonly postId: string;
  /** Where the post stands (`Written["status"]["_tag"]`). */
  readonly stage: PostStage;
  /** The post's targets, as its details hold them. */
  readonly targets: readonly Pick<
    Target,
    "status" | "removedAt" | "socialAccountId"
  >[];
  readonly workspaceId: string;
}) => {
  const workspaceHref = useWorkspaceHref();
  const t = useTranslations("FollowUps");
  const rules = useAtomValue(workspaceFollowUps(workspaceId));
  const [open, setOpen] = useState(false);

  if (!AsyncResult.isSuccess(rules)) {
    return null;
  }

  const rule = ruleOfPost(rules.value.items, postId);

  if (rule !== undefined) {
    return (
      <FollowsUpLineView
        rule={rule}
        link={
          <Link
            href={workspaceHref(
              workspaceId,
              `/settings/follow-ups?rule=${rule.id}`
            )}
            className="underline underline-offset-4"
          >
            {t("openRule")}
          </Link>
        }
      />
    );
  }

  const offer = followUpOfferOn({ targets }, platformOf);

  if (
    !followable(stage) ||
    !permissions.includes("post:schedule") ||
    offer === "none"
  ) {
    return null;
  }

  return open ? (
    <FollowUpForm
      offer={offer}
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
        {t("followUp")}
      </Button>
    </div>
  );
};
