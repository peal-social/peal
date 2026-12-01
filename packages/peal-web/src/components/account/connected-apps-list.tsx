"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { DateTime, Effect, Exit, Option, Schema } from "effect";
import { Atom, AsyncResult } from "effect/reactivity";
import { useFormatter, useTranslations } from "next-intl";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Button } from "peal-ui/components/button";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowDescription,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useState } from "react";

import { useHydrated } from "#components/media/use-hydrated.ts";
import { InTimeZone } from "#components/notices/in-time-zone.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import { browserTimeZone } from "#posts/zoned-time.ts";

// The command line's OAuth client, which the server registers itself.
const cliClientId = "peal-cli";

const ConsentSchema = Schema.Struct({
  clientId: Schema.String,
  createdAt: Schema.optional(Schema.NullOr(Schema.String)),
  id: Schema.String,
  // The workspace the consent was given for, where the client is bound to one.
  referenceId: Schema.optional(Schema.NullOr(Schema.String)),
  scopes: Schema.Array(Schema.String),
});

const ClientSchema = Schema.Struct({
  client_name: Schema.optionalKey(Schema.String),
});

/** An application acting for the person, as the list shows it. */
export interface ConnectedApp {
  readonly id: string;
  readonly name: Option.Option<string>;
  readonly clientId: string;
  readonly scopes: readonly string[];
  readonly authorizedAt: Option.Option<DateTime.Utc>;
}

// A GET of Better Auth's, with the visitor's cookie, its answer decoded.
const authGet = <S extends Schema.Top>(path: string, schema: S) =>
  Effect.tryPromise(async () => {
    const response = await fetch(`/api/auth${path}`, {
      credentials: "same-origin",
    });

    if (!response.ok) {
      throw new Error(`${response.status}`);
    }

    const body: unknown = await response.json();

    return body;
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)));

/**
 * The consents the person gave applications (Better Auth's OAuth server,
 * `/oauth2/get-consents`), each named as its client registered.
 */
const connectedAppsAtom = Atom.make(
  authGet("/oauth2/get-consents", Schema.Array(ConsentSchema)).pipe(
    Effect.flatMap((consents) =>
      Effect.forEach(
        consents,
        (consent) =>
          authGet(
            `/oauth2/public-client?client_id=${encodeURIComponent(consent.clientId)}`,
            ClientSchema
          ).pipe(
            Effect.map(({ client_name }): ConnectedApp => ({
              authorizedAt: Option.fromNullishOr(consent.createdAt).pipe(
                Option.flatMap(DateTime.make)
              ),
              clientId: consent.clientId,
              id: consent.id,
              name: Option.fromUndefinedOr(client_name),
              scopes: consent.scopes,
            })),
            Effect.orElseSucceed((): ConnectedApp => ({
              authorizedAt: Option.none(),
              clientId: consent.clientId,
              id: consent.id,
              name: Option.none(),
              scopes: consent.scopes,
            }))
          ),
        { concurrency: 4 }
      )
    )
  )
);

/**
 * Stops an application acting for the person: the server deletes its
 * consent and the tokens issued under it (`POST
 * /api/me/applications/{consentId}/revoke`). An access token it holds
 * already ends within its fifteen minutes. Fails on any answer but 204.
 */
export const revokeApp = (consentId: string) =>
  Effect.tryPromise(async () => {
    const response = await fetch(
      `/api/me/applications/${encodeURIComponent(consentId)}/revoke`,
      { credentials: "same-origin", method: "POST" }
    );

    if (response.status !== 204) {
      throw new Error(`${response.status}`);
    }
  });

/** Revoke, after a confirmation that names the application and what it keeps for 15 minutes. */
const RevokeAppButton = ({
  name,
  onRevoke,
  pending,
}: {
  readonly name: string;
  readonly onRevoke: () => void;
  readonly pending: boolean;
}) => {
  const t = useTranslations("AccountSettings.apps");
  const settings = useTranslations("Settings");

  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={<Button size="sm" variant="outline" disabled={pending} />}
        aria-label={t("revokeApp", { name })}
      >
        {pending ? t("revoking") : t("revoke")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("revokeTitle", { name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("revokeDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onRevoke}>
            {t("revoke")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/**
 * The applications acting for the person: each one's name, what it may
 * do and since when, and, where `onRevoke` is given, Revoke.
 */
export const ConnectedAppsView = ({
  apps,
  onRevoke,
  revoking = null,
}: {
  readonly apps: readonly ConnectedApp[];
  readonly onRevoke?: (app: ConnectedApp, name: string) => void;
  /** The consent being revoked now, if any. */
  readonly revoking?: string | null;
}) => {
  const t = useTranslations("AccountSettings.apps");
  const format = useFormatter();

  const nameOf = (app: ConnectedApp) =>
    app.clientId === cliClientId
      ? t("cli")
      : Option.getOrElse(app.name, () => app.clientId);

  return (
    <SettingsCard>
      {apps.length === 0 ? (
        <SettingsRow>
          <SettingsRowDescription>{t("empty")}</SettingsRowDescription>
        </SettingsRow>
      ) : (
        <ul className="divide-y">
          {apps.map((app) => (
            <li key={app.id} className="flex flex-col gap-1 px-4 py-3">
              <span className="flex items-center justify-between gap-2 text-sm font-medium">
                {nameOf(app)}
                {onRevoke === undefined ? null : (
                  <RevokeAppButton
                    name={nameOf(app)}
                    pending={revoking === app.id}
                    onRevoke={() => {
                      onRevoke(app, nameOf(app));
                    }}
                  />
                )}
              </span>
              {Option.isSome(app.authorizedAt) ? (
                <span className="text-muted-foreground text-sm">
                  {t("authorized", {
                    date: format.dateTime(
                      DateTime.toDate(app.authorizedAt.value),
                      { dateStyle: "medium" }
                    ),
                  })}
                </span>
              ) : null}
              <span className="text-muted-foreground font-mono text-xs">
                {app.scopes.join(" ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
};

const LoadedApps = () => {
  const result = useAtomValue(connectedAppsAtom);
  const reload = useAtomRefresh(connectedAppsAtom);
  const t = useTranslations("AccountSettings.apps");
  const [revoking, setRevoking] = useState<string | null>(null);

  const revoke = (app: ConnectedApp, name: string) => {
    setRevoking(app.id);
    void Effect.runPromiseExit(revokeApp(app.id)).then((exit) => {
      setRevoking(null);

      if (Exit.isFailure(exit)) {
        toast.error(t("revokeFailed", { name }));

        return false;
      }

      toast.success(t("revoked", { name }));
      reload();

      return true;
    });
  };

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => (
      <ConnectedAppsView apps={value} onRevoke={revoke} revoking={revoking} />
    ),
  });
};

/**
 * The applications acting for the person through OAuth, such as the
 * command line and MCP clients, in the reader's time zone, once the page
 * runs.
 */
export const ConnectedAppsList = () =>
  useHydrated() ? (
    <InTimeZone timeZone={browserTimeZone()}>
      <LoadedApps />
    </InTimeZone>
  ) : (
    <SettingsLoading />
  );
