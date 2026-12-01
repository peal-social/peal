"use client";

import { Exit, Option } from "effect";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import { toast } from "peal-ui/components/toast";
import { useId, useRef, useState, useTransition } from "react";
import type { SubmitEvent } from "react";

import { newCommandId, settleCreditProblem } from "#staff/actions.ts";
import { staffErrorKey } from "#staff/errors.ts";
import type { StaffErrorKey } from "#staff/errors.ts";

// One line of the form, with what to write in it.
const Field = ({
  hint,
  label,
  onChange,
  required = false,
  value,
}: {
  readonly hint?: string;
  readonly label: string;
  readonly onChange: (value: string) => void;
  readonly required?: boolean;
  readonly value: string;
}) => {
  const id = useId();

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        maxLength={500}
        required={required}
        autoComplete="off"
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          {hint}
        </p>
      )}
    </div>
  );
};

/**
 * Marks money owed back that the payment provider did not give as settled
 * by hand, by the problem's key, with how it was settled and the refund
 * made, if one was. Settled already, it stays as it was. The server has
 * no staff read of the problems: the key comes from the alert that
 * reported one.
 */
export const SettleCreditProblem = () => {
  const t = useTranslations("Staff.billingAccounts.creditProblems");
  const errors = useTranslations("Staff.errors");
  const [key, setKey] = useState("");
  const [reason, setReason] = useState("");
  const [refundId, setRefundId] = useState("");
  const [error, setError] = useState<StaffErrorKey | null>(null);
  const [isPending, startTransition] = useTransition();
  // The same settlement sent again, after a lost answer, is one.
  const commandId = useRef(newCommandId());

  const ready = key.trim() !== "" && reason.trim() !== "";

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!ready) {
      return;
    }

    startTransition(async () => {
      const exit = await settleCreditProblem(
        {
          key: key.trim(),
          reason: reason.trim(),
          refundId: refundId.trim() === "" ? null : refundId.trim(),
        },
        commandId.current
      );

      setError(Option.getOrNull(staffErrorKey(exit)));

      if (Exit.isSuccess(exit)) {
        commandId.current = newCommandId();
        setKey("");
        setReason("");
        setRefundId("");
        toast.success(t("settledToast"));
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex max-w-lg flex-col gap-4">
      <Field
        label={t("key")}
        hint={t("keyHint")}
        required
        value={key}
        onChange={setKey}
      />
      <Field label={t("reason")} required value={reason} onChange={setReason} />
      <Field
        label={t("refundId")}
        hint={t("refundIdHint")}
        value={refundId}
        onChange={setRefundId}
      />
      {error === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>{errors(error)}</AlertDescription>
        </Alert>
      )}
      <div>
        <Button
          type="submit"
          variant="outline"
          disabled={!ready || isPending}
          focusableWhenDisabled
        >
          {t("settle")}
        </Button>
      </div>
    </form>
  );
};
