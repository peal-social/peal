"use client";

import { useTranslations } from "next-intl";
import {
  maxCommentLength as maxFollowUpCommentLength,
  maxLikes as maxLikesThreshold,
} from "peal-domain-publishing/FollowUps/Terms";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { Checkbox } from "peal-ui/components/checkbox";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import { Textarea } from "peal-ui/components/textarea";
import { useId } from "react";
import type { ReactNode } from "react";

import { carriedOf } from "#follow-ups/rules.ts";
import type {
  FollowUpDraft,
  FollowUpOffer,
  FollowUpRule,
  Reached,
} from "#follow-ups/rules.ts";

// The views of follow-up rules: a rule, the line a post shows, and the
// form that starts one, whatever fetched them. Their state is in
// follow-ups-settings.tsx and post-follow-up.tsx.

/** What a rule does, in the reader's words. */
export const useActionText = () => {
  const t = useTranslations("FollowUps");

  return (rule: FollowUpRule): string => {
    const what = {
      comment: rule.comment === null ? "no" : "yes",
      repost: rule.repost ? "yes" : "no",
    };

    return rule.minutes === null
      ? t("does", { ...what, likes: rule.likes ?? 0 })
      : t("doesAfter", { ...what, minutes: rule.minutes });
  };
};

/** Where a rule acts: a line per account it reaches, with what goes out there and why the rest does not. */
export const RuleReachView = ({
  reached,
  rule,
}: {
  readonly reached: readonly Reached[];
  readonly rule: Pick<FollowUpRule, "comment" | "repost">;
}) => {
  const t = useTranslations("FollowUps");

  return reached.length === 0 ? null : (
    <ul className="text-muted-foreground flex flex-col gap-0.5 text-xs">
      {reached.map((account) => (
        <li key={account.socialAccountId}>
          {t("carries", {
            platform: account.platform,
            ...carriedOf(rule, account),
          })}
        </li>
      ))}
    </ul>
  );
};

/** A rule as a list shows it, with what it sends and where it stands. */
export const FollowUpRuleView = ({
  actions,
  highlighted = false,
  reach = null,
  rule,
  scope,
}: {
  readonly actions: ReactNode;
  /** Whether the page was opened for this rule. */
  readonly highlighted?: boolean;
  /** Where it acts (`RuleReachView`), once read. */
  readonly reach?: ReactNode;
  readonly rule: FollowUpRule;
  /** A link to the post, or the channel's name. */
  readonly scope: ReactNode;
}) => {
  const t = useTranslations("FollowUps");
  const actionText = useActionText();
  const titleId = useId();

  return (
    <li
      aria-labelledby={titleId}
      aria-current={highlighted ? "true" : undefined}
      className="aria-[current=true]:bg-muted/50 flex flex-col gap-3 px-4 py-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span id={titleId} className="text-sm font-medium">
              {actionText(rule)}
            </span>
            <Badge variant={rule.status === "active" ? "secondary" : "outline"}>
              {t("status", { status: rule.status })}
            </Badge>
            {rule.approval === "pending" ? (
              <Badge variant="outline">{t("awaitingApproval")}</Badge>
            ) : null}
          </div>
          <p className="text-muted-foreground text-sm">{scope}</p>
          {reach}
          {rule.comment === null ? null : (
            <p dir="auto" className="text-sm whitespace-pre-wrap">
              {rule.comment}
            </p>
          )}
          {rule.status === "ended" ? (
            <p className="text-sm">
              {t("ended", { reason: rule.endedReason ?? "stopped" })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
    </li>
  );
};

/** The line a post shows of its rule, with a link to the rules. */
export const FollowsUpLineView = ({
  link,
  rule,
}: {
  readonly link: ReactNode;
  readonly rule: FollowUpRule;
}) => {
  const t = useTranslations("FollowUps");
  const actionText = useActionText();

  return (
    <p className="text-sm">
      {t("followsUp", { what: actionText(rule) })} {link}
    </p>
  );
};

/**
 * The form that starts a rule on a post: a comment and a repost where the
 * post's platforms take them (`offer`), each alone where only it acts.
 */
export const FollowUpFormView = ({
  busy,
  draft,
  error,
  offer,
  onCancel,
  onChange,
  onSubmit,
}: {
  readonly busy: boolean;
  readonly draft: FollowUpDraft;
  readonly error: string | null;
  /** What the post's platforms take. */
  readonly offer: Exclude<FollowUpOffer, "none">;
  readonly onCancel: () => void;
  readonly onChange: (draft: FollowUpDraft) => void;
  readonly onSubmit: () => void;
}) => {
  const t = useTranslations("FollowUps");
  const likesId = useId();
  const commentId = useId();
  const repostId = useId();

  return (
    <form
      className="flex flex-col gap-3 rounded-md border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <p className="text-muted-foreground text-sm">
        {t("form.description", { offered: offer })}
      </p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={likesId}>{t("form.likes")}</Label>
        <Input
          id={likesId}
          inputMode="numeric"
          value={draft.likes}
          max={maxLikesThreshold}
          onChange={(event) => {
            onChange({ ...draft, likes: event.target.value });
          }}
        />
      </div>
      {offer === "repost" ? null : (
        <div className="flex flex-col gap-1">
          <Label htmlFor={commentId}>{t("form.comment")}</Label>
          <Textarea
            id={commentId}
            dir="auto"
            value={draft.comment}
            maxLength={maxFollowUpCommentLength}
            onChange={(event) => {
              onChange({ ...draft, comment: event.target.value });
            }}
          />
          <p className="text-muted-foreground text-xs">
            {t("form.commentHelp")}
          </p>
        </div>
      )}
      {offer === "comment" ? null : (
        <div className="flex items-center gap-2">
          <Checkbox
            id={repostId}
            checked={draft.repost}
            onCheckedChange={(checked) => {
              onChange({ ...draft, repost: checked === true });
            }}
          />
          <Label htmlFor={repostId}>
            {t("form.repost", { offered: offer })}
          </Label>
        </div>
      )}
      <p className="text-muted-foreground text-xs">{t("form.public")}</p>
      {error === null ? null : (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {t("form.start")}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("form.cancel")}
        </Button>
      </div>
    </form>
  );
};
