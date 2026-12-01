"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit } from "effect";
import { useTranslations } from "next-intl";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Button } from "peal-ui/components/button";
import { useState, useTransition } from "react";
import type { ReactNode, SubmitEvent } from "react";

import { closeAccount } from "#account/closure.ts";
import type { Held } from "#account/closure.ts";
import { refusalOf } from "#api/refusals.ts";
import type { Refusal } from "#api/refusals.ts";
import { browserStorage, forgetPersonKeys } from "#auth/person-storage.ts";
import { useSignOut } from "#auth/use-sign-out.ts";
import { LastOwnerOf } from "#components/account/last-owner-of.tsx";
import { FormField } from "#components/auth/form-field.tsx";
import { RefusalLine } from "#components/refusal-line.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";

/**
 * The right to erasure: closes the account once its address is typed
 * again (the access model's `CloseAccount`, in the person's own session),
 * forgets what the browser kept of their work, then signs out
 * (`useSignOut`). The model forgets the account afterwards, in every
 * model, and refuses then while the person alone owns a workspace others
 * use: the dialog reads the model's verdict after sending (`Closure`) and
 * lists the workspaces it names, each
 * linked to its members page. `legalHold` says what the law has this
 * server keep, if anything.
 */
export const DeleteAccount = ({
  email,
  legalHold,
  userId,
}: {
  readonly email: string;
  readonly legalHold: ReactNode;
  /** The account's id, whose unfinished work the browser forgets. */
  readonly userId: string;
}) => {
  const t = useTranslations("AccountSettings.delete");
  const workspaceHref = useWorkspaceHref();

  const ownerLink = (workspace: Held) => (
    <Link
      href={workspaceHref(workspace.workspaceId, "/settings/members")}
      className="underline underline-offset-4"
    >
      {workspace.name}
    </Link>
  );

  const settings = useTranslations("Settings");
  const close = useAtomSet(closeAccount, { mode: "promiseExit" });
  const [typed, setTyped] = useState("");
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [held, setHeld] = useState<readonly Held[]>([]);
  const [isPending, startTransition] = useTransition();
  const { leaving, signOut } = useSignOut();
  const busy = isPending || leaving;
  const confirmed = typed.trim().toLowerCase() === email.toLowerCase();

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setTyped("");
      setRefusal(null);
      setHeld([]);
    }
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    startTransition(async () => {
      const exit = await close(userId);

      if (Exit.isFailure(exit)) {
        setHeld([]);
        setRefusal(refusalOf(exit.cause));

        return;
      }

      if (exit.value._tag === "Held") {
        setRefusal(null);
        setHeld(exit.value.workspaces);

        return;
      }

      // The account is being forgotten: so is what this browser kept of
      // its work (the Studio's drafts, the agent panel's tabs, the
      // analytics boards) in every workspace.
      forgetPersonKeys(browserStorage(), userId);
      await signOut({ notice: "accountDeleted", to: "/" });
    });
  };

  return (
    <AlertDialog onOpenChange={handleOpenChange}>
      <AlertDialogTrigger render={<Button variant="outline" />}>
        {t("open")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("closeDescription")} {legalHold}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {held.length > 0 ? (
            <LastOwnerOf workspaces={held} link={ownerLink} />
          ) : null}
          <RefusalLine refusal={refusal} />
          <FormField
            id="delete-account-email"
            type="email"
            autoComplete="off"
            label={t("typeEmail", { email })}
            value={typed}
            onChange={setTyped}
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>
              {settings("cancel")}
            </AlertDialogCancel>
            <Button
              type="submit"
              variant="destructive"
              disabled={busy || !confirmed}
              focusableWhenDisabled
            >
              {busy ? t("deleting") : t("confirm")}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
};
