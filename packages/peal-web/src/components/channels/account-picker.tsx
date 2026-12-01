"use client";

import { useAtomRefresh } from "@effect/atom-react";
import { Effect, Exit, Option } from "effect";
import { useLocale, useTranslations } from "next-intl";
import type { ChannelPlatform } from "peal-contract/platform";
import { isSocial } from "peal-domain-social-accounts/Platform";
import type { Login } from "peal-domain-social-accounts/Platform";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import { rosterAtom } from "#channels/accounts.ts";
import { failureOf } from "#channels/channel-refusal.ts";
import type { ChannelErrorKey } from "#channels/channel-refusal.ts";
import { chooseAccounts, connectedNames } from "#channels/connect-api.ts";
import type { ConnectOption } from "#channels/connect-api.ts";
import { nextStep, recordStep, runAt } from "#channels/connect-run.ts";
import { useConnect } from "#channels/use-connect.ts";
import { leaveSignInTab, useRunStep } from "#channels/use-run-step.ts";
import {
  AccountPickerView,
  toggled,
} from "#components/channels/account-picker-view.tsx";
import { useSetupName } from "#components/setup/setup-card-view.tsx";
import {
  useSetupChannelsHref,
  useWorkspaceHref,
} from "#components/shell/workspace-addresses.tsx";
import { getPathname, Link, useRouter } from "#i18n/navigation.ts";

interface AccountPickerProps {
  readonly accounts: readonly ConnectOption[];
  /** The way in the sign-in came through, which starting over takes; none where the platform has one. */
  readonly login?: Login | null;
  readonly platform: ChannelPlatform;
  /** What the server answered the sign-in with, sent back with the pick. */
  readonly selection: string;
  readonly workspaceId: string;
}

// Sends the member's choice, then returns to the channels. After a
// failure, the member tries again, or signs in again for a new choice. In
// a run of a new workspace's setup step, the choice is the step's outcome,
// and the tab goes on to the next platform, or back to the setup step;
// leaving without choosing skips the platform.
export const AccountPicker = ({
  accounts,
  login = null,
  platform,
  selection,
  workspaceId,
}: AccountPickerProps) => {
  const workspaceHref = useWorkspaceHref();
  const t = useTranslations("MetaChannels");
  const router = useRouter();
  const refreshChannels = useAtomRefresh(rosterAtom(workspaceId));
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [error, setError] = useState<ChannelErrorKey | null>(null);
  const [isPending, startTransition] = useTransition();
  const signIn = useConnect(workspaceId, platform);
  const nameOf = useSetupName();
  const [continuing, setContinuing] = useState<string | null>(null);

  const setupHref = useSetupChannelsHref();
  const locale = useLocale();

  // Back to the setup step the run started on.
  const toSetup = () => {
    leaveSignInTab(getPathname({ href: setupHref(workspaceId), locale }));
  };

  const runStep = useRunStep({ onRefused: toSetup });

  // The setup run whose next step is this platform's sign-in, if any.
  const runNow = () =>
    isSocial(platform) ? runAt(workspaceId, platform) : null;

  const handleToggle = (accountId: string, checked: boolean) => {
    setSelected((before) => toggled(accounts, before, accountId, checked));
  };

  const handleSubmit = () => {
    startTransition(async () => {
      const exit = await Effect.runPromiseExit(
        chooseAccounts({
          picked: [...selected],
          platform,
          selection,
          workspaceId,
        })
      );

      if (Exit.isSuccess(exit) && exit.value._tag === "Connected") {
        refreshChannels();
        const count = exit.value.socialAccountIds.length;
        const run = runNow();
        const step = run === null ? null : nextStep(run);

        if (run === null || step === null) {
          toast.success(t("connected", { count }));
          router.replace(workspaceHref(workspaceId, "/channels"));

          return;
        }

        const after = recordStep(run, step.platform, {
          _tag: "connected",
          handles: connectedNames(exit.value),
        });

        const next = nextStep(after);

        if (next === null) {
          toast.success(t("connected", { count }));
          toSetup();

          return;
        }

        setContinuing(
          t("continuing", { count, name: nameOf(next.platform, next.login) })
        );
        runStep.start(after);

        return;
      }

      setError(Option.getOrElse(failureOf(exit), () => "unknown" as const));
    });
  };

  if (continuing !== null) {
    return (
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {continuing}
      </p>
    );
  }

  const run = runNow();
  const step = run === null ? null : nextStep(run);

  return (
    <AccountPickerView
      accounts={accounts}
      cancel={
        run === null || step === null ? (
          <Button
            variant="outline"
            render={<Link href={workspaceHref(workspaceId, "/channels")} />}
          >
            {t("cancel")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              recordStep(run, step.platform, { _tag: "skipped" });
              toSetup();
            }}
          >
            {t("skip")}
          </Button>
        )
      }
      error={signIn.error ?? error}
      isPending={isPending || signIn.isPending || runStep.isPending}
      onSubmit={handleSubmit}
      onToggle={handleToggle}
      platform={platform}
      selected={selected}
      startOver={
        <Button
          type="button"
          variant="outline"
          disabled={signIn.isPending}
          focusableWhenDisabled
          onClick={() => {
            signIn.start(login === null ? {} : { login });
          }}
        >
          {signIn.isPending
            ? t("connecting")
            : t("startOver", { connection: login ?? "none", platform })}
        </Button>
      }
    />
  );
};
