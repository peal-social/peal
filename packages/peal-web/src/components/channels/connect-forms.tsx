"use client";

import { useAtomRefresh } from "@effect/atom-react";
import { Effect, Exit, Option } from "effect";
import { useTranslations } from "next-intl";
import type { ChannelPlatform } from "peal-contract/platform";
import type { Login } from "peal-domain-social-accounts/Platform";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "peal-ui/components/card";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";
import type { ChangeEvent, SubmitEvent } from "react";

import { rosterAtom } from "#channels/accounts.ts";
import { useChannelErrorText } from "#channels/channel-error-text.ts";
import { failureOf } from "#channels/channel-refusal.ts";
import type { ChannelErrorKey } from "#channels/channel-refusal.ts";
import { connectedNames, connectWithSecret } from "#channels/connect-api.ts";
import type { Connectable, Ended } from "#channels/connect-api.ts";
import { useConnect } from "#channels/use-connect.ts";
import { AccountPicker } from "#components/channels/account-picker.tsx";
import { ConnectChat } from "#components/channels/connect-chat.tsx";
import { ConnectInstagram } from "#components/channels/connect-instagram.tsx";
import { ConnectLinkedIn } from "#components/channels/connect-linkedin.tsx";
import {
  ConnectMeta,
  isMetaPlatform,
} from "#components/channels/connect-meta.tsx";
import {
  ConnectKeySite,
  ConnectWebsite,
  ConnectWordPressCom,
} from "#components/channels/connect-website.tsx";

const ErrorMessage = ({
  error,
}: {
  readonly error: ChannelErrorKey | null;
}) => {
  const errorText = useChannelErrorText();

  return error === null ? null : (
    <Alert variant="destructive">
      <AlertDescription>{errorText(error)}</AlertDescription>
    </Alert>
  );
};

interface FieldProps {
  readonly hint: string;
  readonly id: string;
  readonly label: string;
  readonly onChange: (value: string) => void;
  readonly required: boolean;
  /** A secret: typed in a password field, never shown. */
  readonly secret?: boolean;
  readonly value: string;
}

const Field = ({
  hint,
  id,
  label,
  onChange,
  required,
  secret = false,
  value,
}: FieldProps) => {
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(event.target.value);
  };

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={id}
        type={secret ? "password" : "text"}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        onChange={handleChange}
        aria-describedby={`${id}-hint`}
        required={required}
      />
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {hint}
      </p>
    </div>
  );
};

interface FormProps {
  /** The channel this sign-in connects again; none for a new account. */
  readonly account: string | null;
  readonly platform: ChannelPlatform;
  readonly workspaceId: string;
}

// A platform whose sign-in names a server first: Mastodon's instance.
const ConnectWithServer = ({ account, platform, workspaceId }: FormProps) => {
  const t = useTranslations("ChannelsPage");
  const [instance, setInstance] = useState("");
  const { error, isPending, start } = useConnect(workspaceId, platform);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    start({
      server: instance.trim(),
      socialAccountId: account ?? undefined,
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{t("mastodonTitle")}</h3>
        </CardTitle>
        <CardDescription>{t("mastodonDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <ErrorMessage error={error} />
          <Field
            id={`${platform}-instance`}
            label={t("instance")}
            hint={t("instanceHint")}
            value={instance}
            onChange={setInstance}
            required
          />
          <Button type="submit" disabled={isPending} focusableWhenDisabled>
            {isPending ? t("connecting") : t("connectMastodon")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
};

// A platform whose sign-in is a secret the member gives on this page:
// Bluesky's handle and an app password made for Peal, sent to the server
// once, never kept in the browser.
const ConnectWithSecret = ({
  account,
  onConnected,
  platform,
  workspaceId,
}: FormProps & { readonly onConnected: () => void }) => {
  const t = useTranslations("ChannelsPage");
  const refreshChannels = useAtomRefresh(rosterAtom(workspaceId));
  const [identifier, setIdentifier] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<ChannelErrorKey | null>(null);

  const [choice, setChoice] = useState<Extract<
    Ended,
    { readonly _tag: "Choose" }
  > | null>(null);

  const [isPending, startTransition] = useTransition();

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      const exit = await Effect.runPromiseExit(
        connectWithSecret({
          identifier: identifier.trim(),
          platform,
          secret,
          socialAccountId: account ?? undefined,
          workspaceId,
        })
      );

      if (Exit.isFailure(exit)) {
        setError(Option.getOrElse(failureOf(exit), () => "unknown" as const));

        return;
      }

      setSecret("");

      if (exit.value._tag === "Choose") {
        setChoice(exit.value);

        return;
      }

      refreshChannels();
      const [name] = connectedNames(exit.value);
      toast.success(
        name === undefined
          ? t("secret.connected")
          : t("secret.connectedAccount", { handle: name })
      );
      onConnected();
    });
  };

  if (choice !== null) {
    return (
      <AccountPicker
        accounts={choice.options}
        platform={platform}
        selection={choice.selection}
        workspaceId={workspaceId}
      />
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{t("platform", { platform })}</h3>
        </CardTitle>
        <CardDescription>
          {t("secret.description", { platform })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <ErrorMessage error={error} />
          <Field
            id={`${platform}-identifier`}
            label={t("secret.identifier", { platform })}
            hint={t("secret.identifierHint", { platform })}
            value={identifier}
            onChange={setIdentifier}
            required
          />
          <Field
            id={`${platform}-secret`}
            label={t("secret.secret", { platform })}
            hint={t("secret.secretHint", { platform })}
            value={secret}
            onChange={setSecret}
            required
            secret
          />
          <Button type="submit" disabled={isPending} focusableWhenDisabled>
            {isPending ? t("connecting") : t("secret.connect", { platform })}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
};

// The platforms whose sign-in needs nothing typed first, with words of
// their own in the `PlatformConnect` catalogue.
const buttonPlatforms = [
  "linkedin",
  "x",
  "tiktok",
  "youtube",
  "pinterest",
  "googleBusiness",
  "slack",
  "snapchat",
] as const;

type ButtonPlatform = (typeof buttonPlatforms)[number];

const isButtonPlatform = (
  platform: ChannelPlatform
): platform is ButtonPlatform =>
  buttonPlatforms.some((each) => each === platform);

const ConnectWithButton = ({
  account,
  platform,
  workspaceId,
}: FormProps & { readonly platform: ButtonPlatform }) => {
  const t = useTranslations("PlatformConnect");
  const { error, isPending, start } = useConnect(workspaceId, platform);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{t(`${platform}.title`)}</h3>
        </CardTitle>
        <CardDescription>{t(`${platform}.description`)}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4">
          <ErrorMessage error={error} />
          <Button
            type="button"
            onClick={() => {
              start({ socialAccountId: account ?? undefined });
            }}
            disabled={isPending}
            focusableWhenDisabled
          >
            {isPending ? t("connecting") : t(`${platform}.connect`)}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

// A platform with several ways in (Instagram's, LinkedIn's profile or
// pages): one button each, the server's first one filled.
const ConnectWithLogins = ({
  account,
  logins,
  platform,
  workspaceId,
}: FormProps & { readonly logins: readonly Login[] }) => {
  const { error, isPending, start } = useConnect(workspaceId, platform);

  const onConnect = (login: Login) => {
    start({ login, socialAccountId: account ?? undefined });
  };

  return platform === "instagram" ? (
    <ConnectInstagram
      connections={logins}
      error={error}
      isPending={isPending}
      onConnect={onConnect}
    />
  ) : (
    <ConnectLinkedIn
      connections={logins}
      error={error}
      isPending={isPending}
      onConnect={onConnect}
    />
  );
};

const ConnectWithMeta = ({ account, platform, workspaceId }: FormProps) => {
  const { error, isPending, start } = useConnect(workspaceId, platform);

  return isMetaPlatform(platform) ? (
    <ConnectMeta
      platform={platform}
      error={error}
      isPending={isPending}
      onConnect={() => {
        start({ socialAccountId: account ?? undefined });
      }}
    />
  ) : null;
};

// The order the platforms are offered in.
const offerOrder: readonly ChannelPlatform[] = [
  "mastodon",
  "bluesky",
  "linkedin",
  "x",
  "tiktok",
  "youtube",
  "pinterest",
  "snapchat",
  "googleBusiness",
  "slack",
  "instagram",
  "facebook",
  "threads",
  "wordpress",
  "wordpressCom",
  "devto",
  "hashnode",
  "discord",
  "telegram",
];

/**
 * The platforms a member may start connecting on this server, each once,
 * in the order they are offered: those the server's connect routes name
 * (`GET /api/v1/social-accounts/connect`), which are the platforms it has
 * a sign-in for.
 */
export const connectablesOf = (
  connectable: readonly Connectable[]
): readonly ChannelPlatform[] => {
  const offered = new Set(connectable.map(({ platform }) => platform));

  return offerOrder.filter((platform) => offered.has(platform));
};

// A chat's or a website's own form, for a new account; null for any other platform.
const chatOrSiteForm = (
  platform: ChannelPlatform,
  workspaceId: string,
  docsUrl: string | null
) => {
  if (platform === "discord" || platform === "telegram") {
    return (
      <ConnectChat
        docsUrl={docsUrl}
        platform={platform}
        workspaceId={workspaceId}
      />
    );
  }

  if (platform === "wordpress") {
    return <ConnectWebsite workspaceId={workspaceId} />;
  }

  if (platform === "devto" || platform === "hashnode") {
    return <ConnectKeySite platform={platform} workspaceId={workspaceId} />;
  }

  return platform === "wordpressCom" ? (
    <ConnectWordPressCom workspaceId={workspaceId} />
  ) : null;
};

/**
 * Where a member starts connecting an account of one platform, as this
 * server signs in there: a field for the server first (Mastodon's
 * instance), a secret given here (Bluesky's app password), or a button
 * to the platform's page, Meta's words for Facebook, Instagram and
 * Threads. With `account`, the sign-in connects that channel again.
 */
export const ConnectForm = ({
  account = null,
  connectable,
  docsUrl = null,
  onConnected,
  platform,
  workspaceId,
}: {
  readonly account?: string | null;
  readonly connectable: Connectable;
  /** Where a sign-in made on this page goes once connected: the channels. */
  readonly onConnected: () => void;
  readonly platform: ChannelPlatform;
  readonly workspaceId: string;
  /** Where the docs live, for the chats' step-by-step page; null where none is published. */
  readonly docsUrl?: string | null;
}) => {
  const props = { account, platform, workspaceId };
  const logins = connectable.logins ?? [];

  // A new chat or website: their own words. Connecting one again happens
  // from its row on the channels page.
  const ownForm =
    account === null ? chatOrSiteForm(platform, workspaceId, docsUrl) : null;

  if (ownForm !== null) {
    return ownForm;
  }

  if (
    connectable.signIn === "page" &&
    logins.length > 1 &&
    (platform === "instagram" || platform === "linkedin")
  ) {
    return <ConnectWithLogins {...props} logins={logins} />;
  }

  if (connectable.signIn === "secret") {
    return <ConnectWithSecret {...props} onConnected={onConnected} />;
  }

  if (connectable.server) {
    return <ConnectWithServer {...props} />;
  }

  if (isButtonPlatform(platform)) {
    return <ConnectWithButton {...props} platform={platform} />;
  }

  return <ConnectWithMeta {...props} />;
};
