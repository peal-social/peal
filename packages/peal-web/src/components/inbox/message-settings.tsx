"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Cause, Exit, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { messagesAllowed, Platform } from "peal-domain-inbox/Platform";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "peal-ui/components/alert-dialog";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import {
  SettingsCard,
  SettingsCardBody,
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
  SettingsRowLabel,
  SettingsRowText,
} from "peal-ui/components/settings";
import { Switch } from "peal-ui/components/switch";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { SubmitEvent } from "react";

import { useHydrated } from "#components/media/use-hydrated.ts";
import { useRefusalText } from "#components/refusal-line.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import {
  accountsAtom,
  allowApplication,
  applicationsAtom,
  messagingAtom,
  switchMessages,
} from "#inbox/inbox.ts";

import { useChannelName } from "./inbox-views.tsx";
import type { InboxAccount } from "./inbox-views.tsx";

/** Why the inbox refused to turn an account's messages on, when it said. */
export type MessagesStanding = "reconnect" | "unsupported";

const decodeUnavailable = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.Literal("MessagesUnavailable"),
    standing: Schema.Literals(["available", "reconnect", "unsupported"]),
  })
);

/** The standing a `MessagesUnavailable` refusal names; none for any other failure. */
export const unavailableStandingOf = (
  exit: Exit.Exit<unknown, unknown>
): MessagesStanding | null =>
  Exit.isSuccess(exit)
    ? null
    : Cause.findErrorOption(exit.cause).pipe(
        Option.flatMap(decodeUnavailable),
        Option.map(({ standing }) =>
          standing === "reconnect" ? "reconnect" : "unsupported"
        ),
        Option.getOrNull
      );

// Whether a social account's platform is one the inbox knows.
const isInboxPlatform = Schema.is(Platform);

// Whether the account is Meta's, whose messages its review gates.
const isMeta = (account: InboxAccount) =>
  account.platform === "facebook" || account.platform === "instagram";

/**
 * One social account's row: its name, and its switch at the end, messages
 * read or not. Where the account must allow its messages first (Bluesky's
 * chat, Meta's messaging permissions: `standing` "reconnect"), the row
 * says so in place of the switch; where Peal reads none of its messages
 * (`unsupported`, an Instagram account through a business portfolio
 * among them), it says that, and the switch stays only to turn off
 * messages read before. A Meta account says who may write before Meta's
 * review, and an Instagram one the setting its owner turns on in
 * Instagram. Turning an account's messages off deletes what Peal kept of
 * them, which cannot be undone: the switch asks first.
 */
export const ChannelMessagesView = ({
  account,
  disabled,
  on,
  onSwitch,
  standing = null,
}: {
  readonly account: InboxAccount;
  readonly disabled: boolean;
  readonly on: boolean;
  readonly onSwitch: (on: boolean) => void;
  readonly standing?: MessagesStanding | null;
}) => {
  const t = useTranslations("InboxMessages.settings");
  const settings = useTranslations("Settings");
  const channelName = useChannelName();
  const [confirming, setConfirming] = useState(false);
  const switchId = useId();
  const hintId = useId();
  const meta = isMeta(account);

  const unsupported =
    standing === "unsupported" || account.login === "unifiedLogin";

  if (unsupported && !on) {
    return (
      <SettingsRow>
        <SettingsRowText>
          <SettingsRowLabel>{channelName(account)}</SettingsRowLabel>
          <SettingsRowDescription>
            {t("unsupported", {
              connection:
                account.login === "unifiedLogin" ? "unifiedLogin" : "none",
            })}
          </SettingsRowDescription>
        </SettingsRowText>
        <SettingsRowControl>
          <Badge variant="outline">{t("off")}</Badge>
        </SettingsRowControl>
      </SettingsRow>
    );
  }

  const hints = [
    ...(meta ? [t("metaReview")] : []),
    ...(account.platform === "instagram" ? [t("instagramConnectedTools")] : []),
  ];

  return (
    <SettingsRow>
      <SettingsRowText>
        {standing === "reconnect" ? (
          <SettingsRowLabel>{channelName(account)}</SettingsRowLabel>
        ) : (
          <SettingsRowLabel htmlFor={switchId}>
            {channelName(account)}
          </SettingsRowLabel>
        )}
        {hints.length === 0 ? null : (
          <div id={hintId} className="flex flex-col gap-0.5">
            {hints.map((hint) => (
              <SettingsRowDescription key={hint}>{hint}</SettingsRowDescription>
            ))}
          </div>
        )}
      </SettingsRowText>
      <SettingsRowControl>
        {standing === "reconnect" ? (
          <span className="text-muted-foreground text-sm">
            {meta ? t("metaGrantNeeded") : t("grantNeeded")}
          </span>
        ) : (
          <Switch
            id={switchId}
            checked={on}
            disabled={disabled}
            {...(hints.length === 0 ? {} : { "aria-describedby": hintId })}
            onCheckedChange={(checked: boolean) => {
              if (checked) {
                onSwitch(true);
              } else {
                setConfirming(true);
              }
            }}
          />
        )}
      </SettingsRowControl>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("turnOffTitle", { channel: channelName(account) })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("turnOffDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                onSwitch(false);
              }}
            >
              {t("turnOff")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsRow>
  );
};

// One account's row with its live switch: an account the inbox never knew
// reads as off.
const AccountMessages = ({
  account,
  socialAccountId,
  workspaceId,
}: {
  readonly account: InboxAccount;
  readonly socialAccountId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("InboxMessages.settings");
  const refusalText = useRefusalText();
  const key = `${workspaceId} ${socialAccountId}`;
  const state = useAtomValue(messagingAtom(key));
  const switchOne = useAtomSet(switchMessages, { mode: "promiseExit" });
  const [standing, setStanding] = useState<MessagesStanding | null>(null);
  const [pending, start] = useTransition();

  const on = AsyncResult.isSuccess(state) && state.value?._tag === "On";

  return (
    <ChannelMessagesView
      account={account}
      disabled={pending || AsyncResult.isInitial(state)}
      on={on}
      standing={standing}
      onSwitch={(enabled) => {
        start(async () => {
          const exit = await switchOne({
            on: enabled,
            socialAccountId,
            workspaceId,
          });

          const refused = unavailableStandingOf(exit);

          if (refused !== null) {
            setStanding(refused);

            return;
          }

          if (Exit.isFailure(exit)) {
            toast.error(`${t("failed")} ${refusalText(exit)}`);
          }
        });
      }}
    />
  );
};

/** The view of the applications let read the messages, and the form that lets another. */
export const ApplicationsView = ({
  applications,
  disabled,
  onAllow,
}: {
  readonly applications: readonly string[];
  readonly disabled: boolean;
  readonly onAllow: (clientId: string, allowed: boolean) => void;
}) => {
  const t = useTranslations("InboxMessages.settings");
  const [clientId, setClientId] = useState("");
  const id = useId();

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onAllow(clientId.trim(), true);
    setClientId("");
  };

  return (
    <SettingsCard>
      {applications.length === 0 ? (
        <SettingsRow>
          <SettingsRowDescription>{t("noApplications")}</SettingsRowDescription>
        </SettingsRow>
      ) : (
        <ul className="divide-y">
          {applications.map((application) => (
            <li
              key={application}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            >
              <code className="text-sm">{application}</code>
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  onAllow(application, false);
                }}
              >
                {t("revoke")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <SettingsCardBody>
        <form
          onSubmit={handleSubmit}
          className="flex flex-wrap items-end gap-2"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <Label htmlFor={id}>{t("clientId")}</Label>
            <Input
              id={id}
              value={clientId}
              onChange={(event) => {
                setClientId(event.target.value);
              }}
            />
          </span>
          <Button
            type="submit"
            disabled={disabled || clientId.trim() === ""}
            focusableWhenDisabled
          >
            {t("allow")}
          </Button>
        </form>
      </SettingsCardBody>
    </SettingsCard>
  );
};

// The applications let read the messages, live.
const Applications = ({ workspaceId }: { readonly workspaceId: string }) => {
  const t = useTranslations("InboxMessages.settings");
  const refusalText = useRefusalText();
  const result = useAtomValue(applicationsAtom(workspaceId));
  const allowOne = useAtomSet(allowApplication, { mode: "promiseExit" });
  const [pending, start] = useTransition();

  return (
    <SettingsGroup
      title={t("applications")}
      description={t("applicationsDescription")}
    >
      {AsyncResult.isSuccess(result) ? (
        <ApplicationsView
          applications={result.value?.applications ?? []}
          disabled={pending}
          onAllow={(clientId, allowed) => {
            start(async () => {
              const exit = await allowOne({ allowed, clientId, workspaceId });

              if (Exit.isFailure(exit)) {
                toast.error(`${t("failed")} ${refusalText(exit)}`);
              }
            });
          }}
        />
      ) : (
        <SettingsLoading />
      )}
    </SettingsGroup>
  );
};

/**
 * What the workspace decided about its direct messages, for a member who
 * manages them (messages:manage): which social accounts' messages Peal
 * reads, each switched in person, and which applications may read them.
 */
export const MessageSettingsPanel = ({
  workspaceId,
}: {
  readonly workspaceId: string;
}) => {
  const t = useTranslations("InboxMessages.settings");
  const hydrated = useHydrated();
  const rosterAtom = accountsAtom(workspaceId);
  const roster = useAtomValue(rosterAtom);
  const reload = useAtomRefresh(rosterAtom);

  if (!hydrated || AsyncResult.isInitial(roster)) {
    return (
      <SettingsGroup title={t("title")} description={t("description")}>
        <SettingsLoading />
      </SettingsGroup>
    );
  }

  if (AsyncResult.isFailure(roster)) {
    return (
      <SettingsGroup title={t("title")} description={t("description")}>
        <SettingsLoadFailed onRetry={reload} />
      </SettingsGroup>
    );
  }

  const eligible = Object.entries(roster.value?.accounts ?? {}).filter(
    ([, account]) =>
      isInboxPlatform(account.platform) && messagesAllowed(account.platform)
  );

  return (
    <>
      <SettingsGroup title={t("title")} description={t("description")}>
        <SettingsCard>
          {eligible.length === 0 ? (
            <SettingsRow>
              <SettingsRowDescription>{t("none")}</SettingsRowDescription>
            </SettingsRow>
          ) : (
            eligible.map(([socialAccountId, account]) => (
              <AccountMessages
                key={socialAccountId}
                account={account}
                socialAccountId={socialAccountId}
                workspaceId={workspaceId}
              />
            ))
          )}
        </SettingsCard>
      </SettingsGroup>
      <Applications workspaceId={workspaceId} />
    </>
  );
};
