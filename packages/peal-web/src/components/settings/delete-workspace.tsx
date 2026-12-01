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
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { ChangeEvent } from "react";

import { refusalOf } from "#api/refusals.ts";
import type { Refusal } from "#api/refusals.ts";
import { RefusalLine } from "#components/refusal-line.tsx";
import { useRouter } from "#i18n/navigation.ts";
import { deleteWorkspace } from "#workspaces/atoms.ts";

/**
 * Deletes the workspace, for good, once its name is typed again (the
 * access model's `DeleteWorkspace`, owners only, in their own session):
 * the confirmation stays open while it runs, and says why it was refused.
 * Its subscription ends with it, which the dialog says: the model no
 * longer asks to cancel it first. What every model holds of it is erased
 * afterwards.
 */
export const DeleteWorkspace = ({
  name,
  workspaceId,
}: {
  readonly name: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.delete");
  const settings = useTranslations("Settings");
  const router = useRouter();
  const inputId = useId();
  const remove = useAtomSet(deleteWorkspace, { mode: "promiseExit" });
  const [typed, setTyped] = useState("");
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [isPending, startTransition] = useTransition();
  const confirmed = typed.trim() === name.trim();

  const handleTyped = (event: ChangeEvent<HTMLInputElement>) => {
    setTyped(event.target.value);
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setTyped("");
      setRefusal(null);
    }
  };

  const handleDelete = () => {
    startTransition(async () => {
      const exit = await remove({ name: typed.trim(), workspaceId });

      if (Exit.isFailure(exit)) {
        setRefusal(refusalOf(exit.cause));

        return;
      }

      toast.success(t("deleted", { name }));
      router.push("/");
      router.refresh();
    });
  };

  return (
    <AlertDialog onOpenChange={handleOpenChange}>
      <AlertDialogTrigger render={<Button variant="outline" />}>
        {t("open")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("confirmTitle", { name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("confirmDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <RefusalLine refusal={refusal} />
        <div className="flex flex-col gap-2">
          <Label htmlFor={inputId}>{t("typeName", { name })}</Label>
          <Input
            id={inputId}
            autoComplete="off"
            value={typed}
            onChange={handleTyped}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>
            {settings("cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={!confirmed || isPending}
            focusableWhenDisabled
            onClick={handleDelete}
          >
            {isPending ? t("deleting") : t("confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
