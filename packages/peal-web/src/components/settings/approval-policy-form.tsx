"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { Approvals } from "peal-domain-publishing/Approval/ChooseApprovals.command";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
  SettingsRowLabel,
  SettingsRowText,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useId, useTransition } from "react";

import { useHydrated } from "#components/media/use-hydrated.ts";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import { approvalsAtom, chooseApprovals } from "#publishing/atoms.ts";

const isPolicy = Schema.is(Approvals);

// The policy once read: a select saved as it changes, with what the policy
// chosen means for the team under its label.
const LoadedPolicy = ({
  mayChange,
  workspaceId,
}: {
  readonly mayChange: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Review.policy");
  const atom = approvalsAtom(workspaceId);
  const current = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const update = useAtomSet(chooseApprovals, { mode: "promiseExit" });
  const [isPending, startTransition] = useTransition();
  const id = useId();

  if (AsyncResult.isFailure(current)) {
    return <SettingsLoadFailed onRetry={reload} />;
  }

  if (!AsyncResult.isSuccess(current)) {
    return <SettingsLoading />;
  }

  const policy = current.value;

  const change = (value: string | null) => {
    if (value === null || !isPolicy(value) || value === policy) {
      return;
    }

    startTransition(async () => {
      const exit = await update({ approvals: value, workspaceId });

      if (Exit.isSuccess(exit)) {
        toast.success(t("saved"));
      } else {
        toast.error(t("saveFailed"));
      }
    });
  };

  return (
    <SettingsCard>
      <SettingsRow>
        <SettingsRowText>
          <SettingsRowLabel id={id}>{t("legend")}</SettingsRowLabel>
          <SettingsRowDescription id={`${id}-hint`}>
            {mayChange ? t("hint", { policy }) : t("readOnly")}
          </SettingsRowDescription>
        </SettingsRowText>
        <SettingsRowControl>
          <Select
            value={policy}
            disabled={!mayChange || isPending}
            onValueChange={change}
          >
            <SelectTrigger aria-labelledby={id} aria-describedby={`${id}-hint`}>
              <SelectValue>{t("option", { policy })}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {Approvals.literals.map((each) => (
                <SelectItem key={each} value={each}>
                  {t("option", { policy: each })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRowControl>
      </SettingsRow>
    </SettingsCard>
  );
};

/**
 * Which of the workspace's posts wait for an approval (the publishing
 * model's `Approvals`, chosen with `ChooseApprovals`), which owners and
 * admins change (`mayChange`, organization:update). Read with the
 * visitor's session, once the page has hydrated; the composer reads the
 * same policy, again once it changes.
 */
export const ApprovalPolicyForm = ({
  mayChange,
  workspaceId,
}: {
  readonly mayChange: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Review.policy");

  return (
    <SettingsGroup title={t("title")} description={t("description")}>
      {useHydrated() ? (
        <LoadedPolicy mayChange={mayChange} workspaceId={workspaceId} />
      ) : (
        <SettingsLoading />
      )}
    </SettingsGroup>
  );
};
