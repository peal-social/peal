"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Effect, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { SocialPlatform as Platform } from "peal-domain-social-accounts/Platform";
import { Button } from "peal-ui/components/button";
import { useState, useSyncExternalStore, useTransition } from "react";

import { connectedNames } from "#channels/connect-api.ts";
import type { Ended } from "#channels/connect-api.ts";
import { forgetConnection } from "#channels/pending-connection.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import {
  connectHostedSecret,
  hostedFailureOf,
  hostedLinkOf,
  startHostedLink,
} from "#connect-link/hosted-api.ts";
import type { HostedErrorKey, HostedLink } from "#connect-link/hosted-api.ts";
import { rememberLink } from "#connect-link/pending-link.ts";
import { tokenOfFragment } from "#review/link-token.ts";

import {
  HostedCard,
  HostedConnected,
  HostedError,
  HostedOver,
  HostedWelcome,
} from "./hosted-views.tsx";

// The link's token is what follows the # in its address: browsers keep it
// to themselves, so it reaches no server's logs, and no other site.
const subscribeToHash = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);

  return () => {
    window.removeEventListener("hashchange", onChange);
  };
};

const tokenInAddress = () => tokenOfFragment(window.location.hash);

// Before the page runs in the browser, the token is not known yet.
const noToken = () => null;

// What the platform chosen asks first, and its first way in.
const offeredOf = (link: HostedLink, platform: Platform) =>
  link.platforms.find((offered) => offered.platform === platform);

// A link that waits: asks what the sign-in needs, then leaves for the
// platform, the tab remembering which link it came from.
const Welcome = ({
  link,
  token,
}: {
  readonly link: HostedLink;
  readonly token: string;
}) => {
  const [chosen, setChosen] = useState<Platform>(link.platform);
  const [value, setValue] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<HostedErrorKey | null>(null);
  const [connected, setConnected] = useState<Ended | null>(null);
  const [isPending, startTransition] = useTransition();
  const offered = offeredOf(link, chosen);

  const handleStart = () => {
    startTransition(async () => {
      // A secret is tried on this page; any other sign-in leaves for the platform's.
      if (offered?.input === "secret") {
        const tried = await Effect.runPromiseExit(
          connectHostedSecret(token, {
            identifier: value.trim(),
            platform: chosen,
            secret,
          })
        );

        if (Exit.isSuccess(tried)) {
          setSecret("");
          setConnected(tried.value);

          return;
        }

        setError(
          Option.match(hostedFailureOf(tried), {
            onNone: (): HostedErrorKey => "unknown",
            onSome: ({ error: why }) => why,
          })
        );

        return;
      }

      const exit = await Effect.runPromiseExit(
        startHostedLink(token, {
          login: offered?.logins[0],
          platform: chosen,
          server: offered?.input === "instance" ? value.trim() : undefined,
        })
      );

      if (exit._tag === "Success") {
        setError(null);
        // This tab is on a link's sign-in now, whatever it started before.
        forgetConnection();
        rememberLink({ platform: chosen, token });
        globalThis.location.assign(exit.value);

        return;
      }

      setError(
        Option.match(hostedFailureOf(exit), {
          onNone: (): HostedErrorKey => "unknown",
          onSome: ({ error: why }) => why,
        })
      );
    });
  };

  if (connected !== null) {
    const remaining = link.platforms
      .filter((each) => !each.connected && each.platform !== chosen)
      .map((each) => each.platform);

    return (
      <HostedConnected
        handles={connectedNames(connected)}
        platform={chosen}
        remaining={remaining}
        returnTo={remaining.length > 0 ? null : link.returnTo}
      />
    );
  }

  return (
    <HostedWelcome
      chosen={chosen}
      error={error}
      isPending={isPending}
      link={link}
      secret={secret}
      value={value}
      onChoose={(platform) => {
        setChosen(platform);
        setValue("");
        setSecret("");
        setError(null);
      }}
      onInput={setValue}
      onSecret={setSecret}
      onStart={handleStart}
    />
  );
};

const Loaded = ({ token }: { readonly token: string }) => {
  const t = useTranslations("ConnectLink");
  const atom = hostedLinkOf(token);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  return AsyncResult.match(result, {
    onFailure: ({ cause }) => {
      const failure = Option.getOrElse(
        hostedFailureOf(Exit.failCause(cause)),
        () => ({ error: "unknown" as const, returnTo: null })
      );

      return (
        <HostedCard host={null} title={t("title")}>
          <HostedError error={failure.error} />
          {failure.error === "notFound" ? null : (
            <div>
              <Button variant="outline" onClick={reload}>
                {t("retry")}
              </Button>
            </div>
          )}
        </HostedCard>
      );
    },
    onInitial: () => (
      <HostedCard host={null} title={t("title")}>
        <p className="text-muted-foreground text-sm" aria-live="polite">
          {t("loading")}
        </p>
      </HostedCard>
    ),
    onSuccess: ({ value: link }) => (
      <HostedCard
        host={link.host}
        title={
          link.platforms.length > 1
            ? t("headingSeveral")
            : t("heading", { platform: link.platform })
        }
      >
        {link.status === "pending" ? (
          <Welcome link={link} token={token} />
        ) : (
          <HostedOver
            host={link.host}
            returnTo={link.returnTo}
            status={link.status}
          />
        )}
      </HostedCard>
    ),
  });
};

/**
 * A connect link's page: who asks for which account, and the way to the
 * platform's sign-in. It reads the link from the browser, once hydrated,
 * so the server counts each visitor by their own address, with the token
 * that follows the # of the page's address, which no server sees.
 */
export const HostedConnect = () => {
  const t = useTranslations("ConnectLink");
  const hydrated = useHydrated();
  const token = useSyncExternalStore(subscribeToHash, tokenInAddress, noToken);

  if (hydrated && token === "") {
    // An address without its token opens nothing.
    return (
      <HostedCard host={null} title={t("title")}>
        <HostedError error="notFound" />
      </HostedCard>
    );
  }

  return hydrated && token !== null ? (
    <Loaded token={token} />
  ) : (
    <HostedCard host={null} title={t("title")}>
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {t("loading")}
      </p>
    </HostedCard>
  );
};
