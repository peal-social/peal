"use client";

import { Option } from "effect";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "peal-ui/components/button";
import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";

import { authClient } from "#auth/client.ts";
import { confirmationResultOf } from "#auth/email-confirmation.ts";
import type { ConfirmationResult } from "#auth/email-confirmation.ts";
import { tellOtherTabs } from "#auth/session-news.ts";
import { expectSignIn } from "#auth/sign-in-arrival.ts";
import { tabStorage } from "#auth/signed-out-notice.ts";
import { AuthCard } from "#components/auth/auth-card.tsx";
import { ResendVerificationForm } from "#components/auth/resend-verification-form.tsx";
import { Link } from "#i18n/navigation.ts";

// What the page shows: the server's answer, a post on its way, or the
// button before anything is posted.
type State = ConfirmationResult | "idle" | "pending";

// Posts the emailed token, from this browser.
const confirmed = async (token: string): Promise<ConfirmationResult> => {
  try {
    return confirmationResultOf(
      await authClient.$fetch("/confirm-email", {
        body: { token },
        method: "POST",
      })
    );
  } catch {
    return "failed";
  }
};

// Who the emailed link signed in, as the session says: the confirmation's
// answer names nobody.
const signedInPerson = async (): Promise<Option.Option<string>> => {
  try {
    const { data } = await authClient.getSession();

    return Option.fromNullishOr(data?.user.id);
  } catch {
    // The server could not be reached: the app's first page tells.
    return Option.none();
  }
};

// Posts the token. Signed in from the email's link: the browser's other
// tabs are told who, or, where the session cannot say yet, the app's
// first page tells them (`TabPerson`).
const post = async (token: string): Promise<ConfirmationResult> => {
  const result = await confirmed(token);

  if (result === "signedIn") {
    Option.match(await signedInPerson(), {
      onNone: () => {
        for (const storage of Option.toArray(tabStorage())) {
          expectSignIn(storage);
        }
      },
      onSome: (userId) => {
        tellOtherTabs({ kind: "signedIn", userId });
      },
    });
  }

  return result;
};

const card = (
  title: string,
  description: string,
  children: ReactNode
): ReactElement => (
  <AuthCard title={title} description={description}>
    <div className="flex flex-col gap-2">{children}</div>
  </AuthCard>
);

/**
 * Confirms the address the emailed token names, once the person presses
 * Confirm my address: opening the link posts nothing, so a mail gateway
 * that opens it changes nothing. Confirmed, the person is signed in. The
 * token leaves the address bar as soon as the page has read it.
 */
export const ConfirmEmail = ({
  token,
}: {
  readonly token: string;
}): ReactElement => {
  const t = useTranslations("VerifyEmailPage");
  const [state, setState] = useState<State>("idle");

  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const send = () => {
    setState("pending");
    void post(token).then(setState);
  };

  if (state === "idle" || state === "pending" || state === "failed") {
    const labels = {
      failed: t("tryAgain"),
      idle: t("confirm"),
      pending: t("confirming"),
    };

    const buttonLabel = labels[state];

    return card(
      t("confirmTitle"),
      state === "failed" ? t("failedDescription") : t("confirmDescription"),
      <Button
        onClick={send}
        disabled={state === "pending"}
        focusableWhenDisabled
      >
        {buttonLabel}
      </Button>
    );
  }

  if (state === "signedIn") {
    return card(
      t("title"),
      t("description"),
      <Link href="/" className={buttonVariants()}>
        {t("continue")}
      </Link>
    );
  }

  // A link that expired, or never worked.
  return card(
    t("invalidTitle"),
    t("invalidDescription"),
    <ResendVerificationForm />
  );
};
