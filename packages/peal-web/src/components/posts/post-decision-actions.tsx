"use client";

import { CheckIcon, MessageSquareIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useState } from "react";

import { RequestChangesDialog } from "#components/review/request-changes-dialog.tsx";
import { usePostDecisions } from "#components/review/use-post-decisions.ts";
import type { DecisionOutcome } from "#components/review/use-post-decisions.ts";
import type { Post } from "#posts/shapes.ts";

/**
 * What a member who may approve does with a post of the list that waits,
 * from its row: approve it, or request changes with a comment, as on the
 * post's page. A decision names the request and what was read, which the
 * post's own state holds. While any decision of the list runs, the
 * buttons wait.
 */
export const PostDecisionActions = ({
  post,
  title,
}: {
  readonly post: Post;
  /** What the list calls the post, which names each button for a screen reader. */
  readonly title: string;
}) => {
  const t = useTranslations("Posts.List");
  const review = useTranslations("Review");
  const { approve, busy, decisionsOf, requestChanges } = usePostDecisions();
  const [asking, setAsking] = useState(false);
  const [decision] = decisionsOf([post]);

  // Says how it went, and whether the decision was taken.
  const sayHowItWent = (outcome: DecisionOutcome): boolean => {
    if (outcome.kind === "refused") {
      toast.error(outcome.reason);

      return false;
    }

    toast.success(
      review(
        outcome.kind === "sentBack" ? "decide.sentBack" : "decide.approved"
      )
    );

    return true;
  };

  return decision === undefined ? null : (
    <div className="flex flex-wrap items-start gap-1">
      <Button
        variant="ghost"
        size="xs"
        aria-label={t("approveLabel", { post: title })}
        disabled={busy}
        focusableWhenDisabled
        onClick={() => {
          void approve(decision).then(sayHowItWent);
        }}
      >
        <CheckIcon aria-hidden />
        {t("approve")}
      </Button>
      <Button
        variant="ghost"
        size="xs"
        aria-label={t("requestChangesLabel", { post: title })}
        disabled={busy}
        focusableWhenDisabled
        onClick={() => {
          setAsking(true);
        }}
      >
        <MessageSquareIcon aria-hidden />
        {t("requestChanges")}
      </Button>
      <RequestChangesDialog
        count={1}
        open={asking}
        onOpenChange={setAsking}
        onSubmit={async (comment) => {
          const taken = sayHowItWent(await requestChanges(decision, comment));

          if (taken) {
            setAsking(false);
          }

          return taken;
        }}
      />
    </div>
  );
};
