"use client";

import { Exit, Option } from "effect";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import { isReason, ReasonField } from "#components/staff/reason-field.tsx";
import { changeFreeTier } from "#staff/actions.ts";
import { staffErrorKey } from "#staff/errors.ts";
import type { StaffErrorKey } from "#staff/errors.ts";

/**
 * Takes the free tier of the customer this workspace pays for away after
 * abuse (nothing included without a payment method), or gives it back,
 * for a reason the staff's audit log keeps. The billing model refuses a
 * workspace that does not pay for its account (`NotBillingWorkspace`).
 * `freeTier` is how the customer stood when the page read it, null when
 * billing knows no customer of this workspace.
 */
export const FreeTierActions = ({
  freeTier: read,
  workspaceId,
}: {
  readonly freeTier: boolean | null;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Staff.billingAccounts");
  const errors = useTranslations("Staff.errors");
  const [freeTier, setFreeTier] = useState<boolean | null>(read);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<StaffErrorKey | null>(null);
  const [isPending, startTransition] = useTransition();
  const ready = isReason(reason) && !isPending;

  const change = (free: boolean) => {
    startTransition(async () => {
      const exit = await changeFreeTier(workspaceId, free, reason.trim());

      setError(Option.getOrNull(staffErrorKey(exit)));

      if (Exit.isSuccess(exit)) {
        setFreeTier(exit.value.freeTier);
        setReason("");
        toast.success(t("required"));
      }
    });
  };

  return (
    <div className="flex max-w-lg flex-col gap-3">
      {freeTier === null ? null : (
        <p className="text-sm">
          {t("freeTier")}: {t("freeTierValue", { freeTier: String(freeTier) })}
        </p>
      )}
      {error === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>{errors(error)}</AlertDescription>
        </Alert>
      )}
      <ReasonField value={reason} onChange={setReason} />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="destructive"
          disabled={!ready || freeTier === false}
          focusableWhenDisabled
          onClick={() => {
            change(false);
          }}
        >
          {isPending ? t("requiring") : t("require")}
        </Button>
        <Button
          variant="outline"
          disabled={!ready || freeTier === true}
          focusableWhenDisabled
          onClick={() => {
            change(true);
          }}
        >
          {t("restore")}
        </Button>
      </div>
    </div>
  );
};
