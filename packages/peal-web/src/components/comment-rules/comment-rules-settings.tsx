"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { AutomationRow } from "peal-domain-inbox/Automation/Automations.query";
import {
  SettingsCard,
  SettingsCardBody,
  SettingsRow,
  SettingsRowDescription,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import { newCommandId } from "#api/atoms.ts";
import { rosterAtom } from "#channels/accounts.ts";
import type { Channel } from "#channels/accounts.ts";
import {
  automationsAtom,
  matchesAtom,
  matchesKey,
  pauseAutomation,
  startAutomation,
  stopAutomation,
} from "#comment-rules/atoms.ts";
import {
  commentRuleRequestOf,
  freshCommentRule,
} from "#comment-rules/rules.ts";
import type { CommentRuleDraft } from "#comment-rules/rules.ts";
import { useChannelLabel } from "#components/channels/channel-label.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { useRefusalText } from "#components/refusal-line.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";

import {
  CommentRuleFormView,
  CommentRuleView,
  RuleActionsView,
} from "./comment-rule-views.tsx";

const RuleActions = ({
  rule,
  workspaceId,
}: {
  readonly rule: AutomationRow;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("CommentRules");
  const refusalText = useRefusalText();
  const pause = useAtomSet(pauseAutomation, { mode: "promiseExit" });
  const stop = useAtomSet(stopAutomation, { mode: "promiseExit" });
  const [busy, start] = useTransition();
  const call = { automationId: rule.automationId, workspaceId };

  const answered = (exit: Exit.Exit<unknown, unknown>, done: string) => {
    if (Exit.isSuccess(exit)) {
      toast.success(done);
    } else {
      toast.error(refusalText(exit));
    }
  };

  return (
    <RuleActionsView
      busy={busy}
      rule={rule}
      onPause={(paused) => {
        start(async () => {
          answered(
            await pause({ ...call, paused }),
            paused ? t("paused") : t("resumed")
          );
        });
      }}
      onStop={() => {
        start(async () => {
          answered(await stop(call), t("stopped"));
        });
      }}
    />
  );
};

const NewRule = ({
  channels,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("CommentRules");
  const refusalText = useRefusalText();
  const workspaceHref = useWorkspaceHref();
  const create = useAtomSet(startAutomation, { mode: "promiseExit" });
  const [draft, setDraft] = useState<CommentRuleDraft>(freshCommentRule);
  const [error, setError] = useState<string | null>(null);
  // The rule's id, drawn once a draft and kept until it starts: sent
  // again after a lost answer, it names the same rule.
  const [automationId, setAutomationId] = useState(newCommandId);
  const [busy, start] = useTransition();

  const submit = () => {
    const asked = commentRuleRequestOf(draft);

    if (asked._tag === "Missing") {
      setError(t(`form.missing.${asked.field}`));

      return;
    }

    start(async () => {
      const exit = await create({
        automationId,
        request: asked.request,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        toast.success(t("started"));
        setDraft(freshCommentRule);
        setAutomationId(newCommandId());
        setError(null);

        return;
      }

      setError(refusalText(exit));
    });
  };

  return (
    <CommentRuleFormView
      busy={busy}
      channels={channels}
      draft={draft}
      error={error}
      renderChannelsLink={(text) => (
        <Link
          href={workspaceHref(workspaceId, "/channels")}
          className="underline underline-offset-4"
        >
          {text}
        </Link>
      )}
      onChange={(changed) => {
        setDraft(changed);
        // Another rule is another id: only the same draft is the same rule.
        setAutomationId(newCommandId());
      }}
      onSubmit={submit}
    />
  );
};

// A rule's row, with how many of its latest matches it answered.
const RuleRow = ({
  channels,
  mayChange,
  rule,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly mayChange: boolean;
  readonly rule: AutomationRow;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("CommentRules");
  const labelOf = useChannelLabel();

  const matches = useAtomValue(
    matchesAtom(matchesKey(workspaceId, rule.automationId))
  );

  const { scope } = rule;

  const channel =
    scope._tag === "SocialAccount"
      ? channels.find(({ id }) => id === scope.socialAccountId)
      : undefined;

  const where = (() => {
    if (scope._tag === "Post") {
      return "post";
    }

    return channel === undefined ? "gone" : "channel";
  })();

  return (
    <CommentRuleView
      replied={
        AsyncResult.isSuccess(matches)
          ? matches.value.filter(({ outcome }) => outcome._tag === "Replied")
              .length
          : null
      }
      rule={rule}
      where={t("where", {
        channel: channel === undefined ? "" : labelOf(channel),
        scope: where,
      })}
      actions={
        mayChange ? <RuleActions rule={rule} workspaceId={workspaceId} /> : null
      }
    />
  );
};

// The rules once read: each in a row of one card, or a line saying there
// is none.
const RuleList = ({
  channels,
  mayChange,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly mayChange: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("CommentRules");
  const atom = automationsAtom(workspaceId);
  const result = useAtomValue(atom);
  const retry = useAtomRefresh(atom);

  if (AsyncResult.isFailure(result)) {
    return <SettingsLoadFailed onRetry={retry} />;
  }

  if (!AsyncResult.isSuccess(result)) {
    return <SettingsLoading />;
  }

  return result.value.length === 0 ? (
    <SettingsCard>
      <SettingsRow>
        <SettingsRowDescription>{t("empty")}</SettingsRowDescription>
      </SettingsRow>
    </SettingsCard>
  ) : (
    <SettingsCard>
      <ul className="divide-y">
        {result.value.map((rule) => (
          <RuleRow
            key={rule.automationId}
            channels={channels}
            mayChange={mayChange}
            rule={rule}
            workspaceId={workspaceId}
          />
        ))}
      </ul>
    </SettingsCard>
  );
};

/**
 * The workspace's comment rules, read once the page has hydrated, under
 * what a rule does (and, to a member who may only read them, that
 * changing them takes another role); then, for one who may change them,
 * the form that starts one.
 */
export const CommentRulesSettings = ({
  mayChange,
  workspaceId,
}: {
  readonly mayChange: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("CommentRules");
  const hydrated = useHydrated();
  const roster = useAtomValue(rosterAtom(workspaceId));
  const retryRoster = useAtomRefresh(rosterAtom(workspaceId));

  const body = (() => {
    if (!hydrated || AsyncResult.isInitial(roster)) {
      return { form: <SettingsLoading />, list: <SettingsLoading /> };
    }

    if (AsyncResult.isFailure(roster)) {
      const failed = <SettingsLoadFailed onRetry={retryRoster} />;

      return { form: failed, list: failed };
    }

    const channels = roster.value;

    return {
      form: <NewRule channels={channels} workspaceId={workspaceId} />,
      list: (
        <RuleList
          channels={channels}
          mayChange={mayChange}
          workspaceId={workspaceId}
        />
      ),
    };
  })();

  return (
    <>
      <SettingsGroup
        title={t("title")}
        description={
          mayChange ? t("description") : `${t("description")} ${t("readOnly")}`
        }
      >
        {body.list}
      </SettingsGroup>
      {mayChange ? (
        <SettingsGroup title={t("form.title")}>
          <SettingsCard>
            <SettingsCardBody>{body.form}</SettingsCardBody>
          </SettingsCard>
        </SettingsGroup>
      ) : null}
    </>
  );
};
