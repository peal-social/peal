"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { AutomationRow } from "peal-domain-inbox/Automation/Automations.query";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import { Textarea } from "peal-ui/components/textarea";
import { useId } from "react";
import type { ReactNode } from "react";

import type { Channel } from "#channels/accounts.ts";
import {
  answeringPlatforms,
  heldChannelsOf,
  ruleChannelsOf,
} from "#comment-rules/rules.ts";
import type { CommentRuleDraft } from "#comment-rules/rules.ts";
import { useChannelLabel } from "#components/channels/channel-label.ts";

// The views of comment rules (the inbox model's automations): a rule with
// what it did, and the form that starts one, whatever fetched them. Their
// state is in comment-rules-settings.tsx.

/**
 * A rule as the list shows it: its keywords, whether it is paused, its
 * reply, where it answers (`where`, the channel's name or "a post"), and
 * how many of the latest comments it answered (`replied`, null while read).
 */
export const CommentRuleView = ({
  actions,
  replied,
  rule,
  where,
}: {
  readonly actions: ReactNode;
  readonly replied: number | null;
  readonly rule: AutomationRow;
  readonly where: string;
}) => {
  const t = useTranslations("CommentRules");
  const titleId = useId();

  return (
    <li aria-labelledby={titleId} className="flex flex-col gap-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span id={titleId} className="text-sm font-medium">
              {t("keywords", { keywords: rule.keywords.join(", ") })}
            </span>
            <Badge variant={rule.paused ? "outline" : "secondary"}>
              {t("status", { status: rule.paused ? "paused" : "active" })}
            </Badge>
          </div>
          <p className="text-sm whitespace-pre-wrap">{rule.reply}</p>
          <p className="text-muted-foreground text-sm">{where}</p>
          {replied === null ? null : (
            <p className="text-muted-foreground text-sm">
              {t("replied", { count: replied })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
    </li>
  );
};

/** What a member may do with a rule: pause or resume it, stop it. */
export const RuleActionsView = ({
  busy,
  onPause,
  onStop,
  rule,
}: {
  readonly busy: boolean;
  /** Pauses the rule (true) or sets it going again (false). */
  readonly onPause: (paused: boolean) => void;
  readonly onStop: () => void;
  readonly rule: AutomationRow;
}) => {
  const t = useTranslations("CommentRules");

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => {
          onPause(!rule.paused);
        }}
      >
        {rule.paused ? t("resume") : t("pause")}
      </Button>
      <Button variant="outline" size="sm" disabled={busy} onClick={onStop}>
        {t("stop")}
      </Button>
    </>
  );
};

/**
 * Why no channel of the workspace can have a rule: each channel on a
 * platform where rules answer that is off or must be connected again,
 * with its fix on the Channels page; else, in one sentence, where rules
 * answer.
 */
const NoRuleChannel = ({
  channels,
  renderChannelsLink,
}: {
  readonly channels: readonly Channel[];
  readonly renderChannelsLink: (text: ReactNode) => ReactNode;
}) => {
  const t = useTranslations("CommentRules.form");
  const tPosts = useTranslations("Posts");
  const format = useFormatter();
  const labelOf = useChannelLabel();
  const answering = answeringPlatforms();
  const held = heldChannelsOf(channels);

  if (held.length > 0) {
    return (
      <ul className="text-muted-foreground flex flex-col gap-1 text-sm">
        {held.map(({ channel, fix }) => (
          <li key={channel.id}>
            {t.rich(fix === "off" ? "heldOff" : "heldReconnect", {
              channel: labelOf(channel),
              channels: renderChannelsLink,
            })}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <p className="text-muted-foreground text-sm">
      {answering.length === 0
        ? t("noPlatform")
        : t("noChannel", {
            platforms: format.list(
              answering.map((platform) => tPosts("platform", { platform })),
              { type: "conjunction" }
            ),
          })}
    </p>
  );
};

/**
 * The form that starts a rule on a channel: it offers the channels a rule
 * may start on (`ruleChannelsOf`), each named with its platform, or says
 * why there is none.
 */
export const CommentRuleFormView = ({
  busy,
  channels,
  draft,
  error,
  onChange,
  onSubmit,
  renderChannelsLink,
}: {
  readonly busy: boolean;
  /** The workspace's channels. */
  readonly channels: readonly Channel[];
  readonly draft: CommentRuleDraft;
  readonly error: string | null;
  readonly onChange: (draft: CommentRuleDraft) => void;
  readonly onSubmit: () => void;
  /** A link to the Channels page, around its text. */
  readonly renderChannelsLink: (text: ReactNode) => ReactNode;
}) => {
  const t = useTranslations("CommentRules");
  const labelOf = useChannelLabel();
  const channelId = useId();
  const keywordsId = useId();
  const replyId = useId();
  const offered = ruleChannelsOf(channels);

  if (offered.length === 0) {
    return (
      <NoRuleChannel
        channels={channels}
        renderChannelsLink={renderChannelsLink}
      />
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={channelId}>{t("form.channel")}</Label>
        <Select
          className="w-full"
          value={draft.channelId}
          onValueChange={(value) => {
            onChange({ ...draft, channelId: value ?? "" });
          }}
        >
          <SelectTrigger id={channelId} className="w-full">
            <SelectValue placeholder={t("form.chooseChannel")} />
          </SelectTrigger>
          <SelectContent>
            {offered.map((channel) => (
              <SelectItem key={channel.id} value={channel.id}>
                {labelOf(channel)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={keywordsId}>{t("form.keywords")}</Label>
        <Input
          id={keywordsId}
          value={draft.keywords}
          onChange={(event) => {
            onChange({ ...draft, keywords: event.target.value });
          }}
        />
        <p className="text-muted-foreground text-xs">
          {t("form.keywordsHelp")}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={replyId}>{t("form.reply")}</Label>
        <Textarea
          id={replyId}
          value={draft.reply}
          onChange={(event) => {
            onChange({ ...draft, reply: event.target.value });
          }}
        />
      </div>
      <p className="text-muted-foreground text-xs">{t("form.public")}</p>
      {error === null ? null : (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" disabled={busy}>
          {t("form.start")}
        </Button>
      </div>
    </form>
  );
};
