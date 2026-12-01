"use client";

import { useAtomRefresh } from "@effect/atom-react";
import { Effect, Exit, Option } from "effect";
import { constVoid } from "effect/Function";
import { useLocale, useTranslations } from "next-intl";
import type { ChannelPlatform } from "peal-contract/platform";
import { isSocial } from "peal-domain-social-accounts/Platform";
import { Alert, AlertDescription, AlertTitle } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { rosterAtom } from "#channels/accounts.ts";
import { useChannelErrorText } from "#channels/channel-error-text.ts";
import { failureOf } from "#channels/channel-refusal.ts";
import type { ChannelErrorKey } from "#channels/channel-refusal.ts";
import { completeConnect, connectedNames } from "#channels/connect-api.ts";
import type { ConnectOption } from "#channels/connect-api.ts";
import {
  amended,
  currentRun,
  nextStep,
  recordStep,
  runAt,
  runErrorOf,
  runWorkspaceFor,
  saveRun,
} from "#channels/connect-run.ts";
import type { ConnectRun, RunOutcome } from "#channels/connect-run.ts";
import {
  forgetConnection,
  pendingWorkspace,
} from "#channels/pending-connection.ts";
import { leaveSignInTab, useRunStep } from "#channels/use-run-step.ts";
import { AccountPicker } from "#components/channels/account-picker.tsx";
import { useSetupName } from "#components/setup/setup-card-view.tsx";
import {
  useSetupChannelsHref,
  useWorkspaceHref,
} from "#components/shell/workspace-addresses.tsx";
import { getPathname, Link, useRouter } from "#i18n/navigation.ts";

/** What the platform added to the callback page's address. */
export interface ConnectCallback {
  readonly state: string;
  readonly code: string | null;
  readonly error: string | null;
  /** The authorization server that sent the browser back (RFC 9207), where it names itself: Bluesky's. */
  readonly iss?: string | null;
}

// The tab's storage only changes from this page's own actions.
const ignoreChanges = () => constVoid;

// The server cannot read the tab's storage: it renders the waiting state,
// under a value no workspace id takes.
const notYetKnown = "";

const unknownOnServer = () => notYetKnown;

interface FailedProps {
  readonly message: string;
  readonly workspaceId: string | null;
}

const Failed = ({ message, workspaceId }: FailedProps) => {
  const workspaceHref = useWorkspaceHref();
  const t = useTranslations("ConnectCallbackPage");

  return (
    <div className="flex flex-col gap-4">
      <Alert variant="destructive">
        <AlertTitle>{t("failedTitle")}</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
      {workspaceId === null ? (
        <Button variant="outline" render={<Link href="/" />}>
          {t("toWorkspaces")}
        </Button>
      ) : (
        <Button
          variant="outline"
          render={<Link href={workspaceHref(workspaceId, "/channels")} />}
        >
          {t("toChannels")}
        </Button>
      )}
    </div>
  );
};

/** The workspace of the setup run holding the platform's sign-in, for a platform a run takes. */
const runWorkspaceOf = (platform: ChannelPlatform): string | null =>
  isSocial(platform) ? runWorkspaceFor(platform) : null;

/** The setup run whose next step is the platform's sign-in in the workspace. */
const runOf = (workspace: string, platform: ChannelPlatform) =>
  isSocial(platform) ? runAt(workspace, platform) : null;

/** Records what the run's next step came to: the platform this page finishes, as `runAt` found it. */
const recordNext = (run: ConnectRun, outcome: RunOutcome): ConnectRun => {
  const step = nextStep(run);

  return step === null ? run : recordStep(run, step.platform, outcome);
};

/** The roster, read again once a sign-in connected an account. */
const RosterRefresh = ({ workspaceId }: { readonly workspaceId: string }) => {
  const refresh = useAtomRefresh(rosterAtom(workspaceId));

  useEffect(() => {
    refresh();
  }, [refresh]);

  return null;
};

interface CompleteConnectionProps {
  /** What the platform added to the page's address; null if unreadable. */
  readonly callback: ConnectCallback | null;
  readonly platform: ChannelPlatform;
}

/**
 * Hands what the platform sent back to the server, for the workspace this
 * tab started the connection in (the server checks it is this member's
 * attempt), then returns to its channels; or shows the accounts the
 * sign-in reached, to choose among. In a run of a new workspace's setup
 * step, it keeps what came of the sign-in and goes on to the next
 * platform's, naming it, or back to the step when the run is over or
 * stopped (a refusal, here or at the next start).
 */
export const CompleteConnection = ({
  callback,
  platform,
}: CompleteConnectionProps) => {
  const workspaceHref = useWorkspaceHref();
  const t = useTranslations("ConnectCallbackPage");
  const chosen = useTranslations("MetaChannels");
  const errors = useChannelErrorText();
  const router = useRouter();
  const nameOf = useSetupName();

  // The line shown while the tab leaves for the run's next platform.
  const [continuing, setContinuing] = useState<string | null>(null);

  const setupHref = useSetupChannelsHref();
  const locale = useLocale();

  // Back to the setup step the run started on.
  const toSetup = useEffectEvent((workspace: string) => {
    leaveSignInTab(getPathname({ href: setupHref(workspace), locale }));
  });

  const runStep = useRunStep({
    onRefused: (run) => {
      leaveSignInTab(getPathname({ href: setupHref(run.workspaceId), locale }));
    },
  });

  // Leaves for the run's next platform, from the effect below.
  const startNext = useEffectEvent((run: ConnectRun) => {
    runStep.start(run);
  });

  // Kept with its workspace: the tab forgets the connection once it is back.
  const [failure, setFailure] = useState<{
    readonly error: ChannelErrorKey;
    readonly workspaceId: string;
  } | null>(null);

  // The accounts the sign-in reached, when the member chooses among them.
  const [choice, setChoice] = useState<{
    readonly accounts: readonly ConnectOption[];
    readonly selection: string;
    readonly workspaceId: string;
  } | null>(null);

  // Where the roster is read again, once an account is connected.
  const [connectedIn, setConnectedIn] = useState<string | null>(null);

  // React runs effects twice in development; a callback completes once.
  const started = useRef(false);

  const workspaceId = useSyncExternalStore(
    ignoreChanges,
    // The connection this tab started, else the run's, which a tab the run
    // opened finishes for: it starts with none of its own
    // (`openSignInTab` forgets any before the tab copies its storage).
    () => pendingWorkspace(platform) ?? runWorkspaceOf(platform),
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

    const finish = async (workspace: string, sent: ConnectCallback) => {
      const exit = await Effect.runPromiseExit(
        completeConnect({ ...sent, platform, workspaceId: workspace })
      );

      forgetConnection();

      const run = runOf(workspace, platform);

      if (Exit.isSuccess(exit)) {
        const ended = exit.value;

        if (ended._tag === "Choose") {
          setChoice({
            accounts: ended.options,
            selection: ended.selection,
            workspaceId: workspace,
          });

          return;
        }

        setConnectedIn(workspace);

        const handles = connectedNames(ended);
        const [handle] = handles;

        const said =
          handle === undefined
            ? chosen("connected", { count: ended.socialAccountIds.length })
            : t("connected", { handle: handles.join(", ") });

        if (run !== null) {
          const after = recordNext(run, {
            _tag: "connected",
            handles,
          });

          const next = nextStep(after);

          if (next === null) {
            toast.success(said);
            toSetup(workspace);

            return;
          }

          setContinuing(
            t("continuing", {
              handle: handles.join(", "),
              name: nameOf(next.platform, next.login ?? null),
            })
          );
          startNext(after);

          return;
        }

        toast.success(said);

        // A platform the step skipped while its sign-in was open here: the
        // run reads it connected, and the step shows the rest.
        const skipped = currentRun();

        if (
          skipped !== null &&
          skipped.workspaceId === workspace &&
          isSocial(platform)
        ) {
          const after = amended(skipped, platform, {
            _tag: "connected",
            handles,
          });

          if (after !== skipped) {
            saveRun(after);
            toSetup(workspace);

            return;
          }
        }

        router.replace(workspaceHref(workspace, "/channels"));

        return;
      }

      if (run !== null) {
        recordNext(run, {
          _tag: "failed",
          error: runErrorOf(
            Option.getOrElse(failureOf(exit), () => "unknown" as const)
          ),
        });
        toSetup(workspace);

        return;
      }

      setFailure({
        error: Option.getOrElse(failureOf(exit), () => "unknown" as const),
        workspaceId: workspace,
      });
    };

    void finish(workspaceId, callback);
  }, [
    callback,
    chosen,
    nameOf,
    platform,
    router,
    t,
    workspaceHref,
    workspaceId,
  ]);

  const refresh =
    connectedIn === null ? null : <RosterRefresh workspaceId={connectedIn} />;

  if (continuing !== null) {
    return (
      <>
        {refresh}
        <p className="text-muted-foreground text-sm" aria-live="polite">
          {continuing}
        </p>
      </>
    );
  }

  if (choice !== null) {
    const run = runOf(choice.workspaceId, platform);

    return (
      <AccountPicker
        accounts={choice.accounts}
        login={run === null ? null : (nextStep(run)?.login ?? null)}
        platform={platform}
        selection={choice.selection}
        workspaceId={choice.workspaceId}
      />
    );
  }

  if (failure !== null) {
    return (
      <Failed
        message={errors(failure.error)}
        workspaceId={failure.workspaceId}
      />
    );
  }

  if (workspaceId === null) {
    return <Failed message={t("lost")} workspaceId={null} />;
  }

  if (workspaceId !== notYetKnown && callback === null) {
    return (
      <Failed message={errors("invalidState")} workspaceId={workspaceId} />
    );
  }

  return (
    <>
      {refresh}
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {t("connecting")}
      </p>
    </>
  );
};
