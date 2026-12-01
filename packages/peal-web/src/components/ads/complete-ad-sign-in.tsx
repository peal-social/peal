"use client";

import { useAtomSet } from "@effect/atom-react";
import { Cause, Effect, Exit, Option } from "effect";
import { constVoid } from "effect/Function";
import { Reactivity } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { Network } from "peal-domain-ads/Network";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";

import { adsChanged } from "#ads/api.ts";
import type { AdsError } from "#ads/errors.ts";
import {
  completeAdSignIn,
  connectAdAccounts,
  explainSignIn,
  forgetAdSignIn,
  pendingAdWorkspace,
} from "#ads/sign-in.ts";
import type { AdListing, AdSignInCallback } from "#ads/sign-in.ts";
import { domainRuntime } from "#api/atoms.ts";
import type { RouteRefused } from "#api/server-route.ts";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link, useRouter } from "#i18n/navigation.ts";

import { AdSignInView, toggledAccounts } from "./ad-sign-in-view.tsx";
import type { AdSignInStep } from "./ad-sign-in-view.tsx";

// The tab's storage only changes from this page's own actions.
const ignoreChanges = () => constVoid;

// The server cannot read the tab's storage: it renders the waiting state,
// under a value no workspace id takes.
const notYetKnown = "";

const unknownOnServer = () => notYetKnown;

/** Why a step failed, explained. */
const failureOf = <A, E extends RouteRefused>(
  exit: Exit.Exit<A, E>
): AdsError =>
  Exit.isSuccess(exit)
    ? { key: "unknown" }
    : explainSignIn(Option.getOrUndefined(Cause.findErrorOption(exit.cause)));

/** Connects the accounts picked, then reads the workspace's ads again. */
const connectPicked = domainRuntime.fn(
  (input: {
    readonly network: Network;
    readonly picked: readonly string[];
    readonly selection: string;
    readonly workspaceId: string;
  }) =>
    connectAdAccounts(input.workspaceId, input.network, input).pipe(
      Reactivity.mutation(adsChanged(input.workspaceId))
    )
);

/** What the server answered a sign-in with, kept with its workspace. */
interface Reached extends AdListing {
  readonly workspaceId: string;
}

interface CompleteAdSignInProps {
  /** What the network added to the page's address; null if unreadable. */
  readonly callback: AdSignInCallback | null;
  readonly network: Network;
}

// Hands what the ad network sent back to the server, for the workspace
// this tab started the sign-in in, then lets the member choose the ad
// accounts to connect, and returns to the workspace's ads.
export const CompleteAdSignIn = ({
  callback,
  network,
}: CompleteAdSignInProps) => {
  const workspaceHref = useWorkspaceHref();
  const t = useTranslations("Ads.callback");
  const router = useRouter();
  const connect = useAtomSet(connectPicked, { mode: "promiseExit" });
  const [isPending, startTransition] = useTransition();

  // Kept with its workspace: the tab forgets the sign-in once it is back.
  const [failure, setFailure] = useState<{
    readonly error: AdsError;
    readonly workspaceId: string;
  } | null>(null);

  const [reached, setReached] = useState<Reached | null>(null);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [error, setError] = useState<AdsError | null>(null);

  // React runs effects twice in development; a sign-in completes once.
  const started = useRef(false);

  const workspaceId = useSyncExternalStore(
    ignoreChanges,
    () => pendingAdWorkspace(network),
    unknownOnServer
  );

  useEffect(() => {
    if (
      started.current ||
      workspaceId === notYetKnown ||
      workspaceId === null ||
      callback === null
    ) {
      return;
    }

    started.current = true;

    const finish = async (workspace: string, returned: AdSignInCallback) => {
      const exit = await Effect.runPromiseExit(
        completeAdSignIn(workspace, network, returned)
      );

      forgetAdSignIn();

      if (Exit.isSuccess(exit)) {
        setReached({ ...exit.value, workspaceId: workspace });

        return;
      }

      setFailure({ error: failureOf(exit), workspaceId: workspace });
    };

    void finish(workspaceId, callback);
  }, [callback, network, workspaceId]);

  const handleSubmit = () => {
    if (reached === null || selected.length === 0) {
      return;
    }

    startTransition(async () => {
      const exit = await connect({
        network,
        picked: selected,
        selection: reached.selection,
        workspaceId: reached.workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        toast.success(
          t("connected", { count: exit.value.adAccountIds.length })
        );
        router.replace(workspaceHref(reached.workspaceId, "/ads"));

        return;
      }

      setError(failureOf(exit));
    });
  };

  const step = ((): AdSignInStep => {
    if (reached !== null) {
      return {
        _tag: "choose",
        accounts: reached.accounts,
        error,
        pending: isPending,
        selected,
      };
    }

    if (failure !== null) {
      return { _tag: "failed", error: failure.error };
    }

    if (workspaceId === null) {
      return { _tag: "lost" };
    }

    return workspaceId !== notYetKnown && callback === null
      ? { _tag: "unreadable" }
      : { _tag: "completing" };
  })();

  // Where the member goes back to: the ads of the workspace once known.
  const known =
    reached?.workspaceId ??
    failure?.workspaceId ??
    (workspaceId === notYetKnown ? null : workspaceId);

  return (
    <AdSignInView
      step={step}
      back={
        known === null ? (
          <Button variant="outline" render={<Link href="/" />}>
            {t("toWorkspaces")}
          </Button>
        ) : (
          <Button
            variant="outline"
            render={<Link href={workspaceHref(known, "/ads")} />}
          >
            {t("toAds")}
          </Button>
        )
      }
      onSubmit={handleSubmit}
      onToggle={(networkAccountId, checked) => {
        setSelected((before) =>
          reached === null
            ? before
            : toggledAccounts(
                reached.accounts,
                before,
                networkAccountId,
                checked
              )
        );
      }}
    />
  );
};
