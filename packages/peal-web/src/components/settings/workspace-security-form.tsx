"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";
import type { ReactNode } from "react";

import { useHydrated } from "#components/media/use-hydrated.ts";
import { refusalOfExit, useRefusalText } from "#components/refusal-line.tsx";
import { requireTwoStep, rosterAtom } from "#workspaces/atoms.ts";

import { SettingsLoadFailed, SettingsLoading } from "./settings-status.tsx";
import { WorkspaceSecurityView } from "./workspace-security-view.tsx";

interface Reader {
  /** A link to the reader's account page. */
  readonly accountLink: ReactNode;
  /** Whether they may require it: an owner, in person. */
  readonly mayChange: boolean;
  /** Whether their own account has two-step verification on. */
  readonly ownEnabled: boolean;
  readonly workspaceId: string;
}

const LoadedSecurity = ({
  accountLink,
  mayChange,
  ownEnabled,
  workspaceId,
}: Reader) => {
  const t = useTranslations("TwoStep");
  const refusalText = useRefusalText();
  const atom = rosterAtom(workspaceId);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const send = useAtomSet(requireTwoStep, { mode: "promiseExit" });
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const change = (required: boolean) => {
    startTransition(async () => {
      const exit = await send({ required, workspaceId });

      setConfirming(false);

      if (Exit.isSuccess(exit)) {
        setError(null);
        toast.success(required ? t("requireOn") : t("requireOff"));

        return;
      }

      // The owner's own account must have it on first.
      const refusal = refusalOfExit(exit);

      setError(
        refusal?._tag === "Refused" && refusal.key === "SecondFactorRequired"
          ? t("requireOwnFirst")
          : refusalText(exit)
      );
    });
  };

  const handleRequire = () => {
    setConfirming(true);
  };

  const handleCancel = () => {
    setConfirming(false);
  };

  const handleConfirm = () => {
    change(true);
  };

  const handleStop = () => {
    change(false);
  };

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => (
      <WorkspaceSecurityView
        accountLink={accountLink}
        confirming={confirming}
        error={error}
        mayChange={mayChange}
        ownEnabled={ownEnabled}
        pending={isPending}
        required={value?.twoStepRequired ?? false}
        without={null}
        onCancel={handleCancel}
        onConfirm={handleConfirm}
        onRequire={handleRequire}
        onStop={handleStop}
      />
    ),
  });
};

/**
 * The workspace's security settings, read live from the access model once
 * the page runs. Who among the members has two-step verification on is
 * the sign-in's, which the server answers for nobody but the person
 * themself yet, so the confirmation names none of them.
 */
export const WorkspaceSecurityForm = (reader: Reader) =>
  useHydrated() ? <LoadedSecurity {...reader} /> : <SettingsLoading />;
