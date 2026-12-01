"use client";

import { useTranslations } from "next-intl";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import { useId } from "react";

/** The longest reason the models take (`StaffReason`). */
export const maxReasonLength = 500;

/** Whether a reason is one the models take: some text, at most the limit. */
export const isReason = (reason: string): boolean =>
  reason.trim() !== "" && reason.trim().length <= maxReasonLength;

/**
 * Why staff act, in their words, which every staff action takes and the
 * staff's audit log keeps: the action's buttons wait for it.
 */
export const ReasonField = ({
  onChange,
  value,
}: {
  readonly onChange: (value: string) => void;
  readonly value: string;
}) => {
  const t = useTranslations("Staff.actionReason");
  const id = useId();

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("label")}</Label>
      <Input
        id={id}
        value={value}
        maxLength={maxReasonLength}
        required
        autoComplete="off"
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <p id={`${id}-hint`} className="text-muted-foreground text-sm">
        {t("hint")}
      </p>
    </div>
  );
};
