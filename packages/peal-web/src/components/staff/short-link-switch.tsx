"use client";

import { Exit, Option } from "effect";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import { Instant } from "#components/staff/instant.tsx";
import { isReason, ReasonField } from "#components/staff/reason-field.tsx";
import { switchShortLink } from "#staff/actions.ts";
import type { LinkStatus } from "#staff/actions.ts";
import { staffErrorKey } from "#staff/errors.ts";
import type { StaffErrorKey } from "#staff/errors.ts";

/** How a short link stands. */
export const ShortLinkStateView = ({
  status,
}: {
  readonly status: LinkStatus;
}) => {
  const t = useTranslations("Staff.shortLinks");

  return (
    <p className="text-sm">
      {status.disabledAt === null ? (
        t("on")
      ) : (
        <>
          {t("off")} <Instant value={status.disabledAt} />
        </>
      )}
    </p>
  );
};

/**
 * Turns the short link with this code off, so it answers 410 Gone and
 * counts nothing, or back on, for a reason the staff's audit log keeps.
 * `status` is how the link stood when the page read it.
 */
export const ShortLinkSwitch = ({
  code,
  status: read,
}: {
  readonly code: string;
  readonly status: LinkStatus;
}) => {
  const t = useTranslations("Staff.shortLinks");
  const errors = useTranslations("Staff.errors");
  const [status, setStatus] = useState<LinkStatus>(read);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<StaffErrorKey | null>(null);
  const [isPending, startTransition] = useTransition();
  const ready = isReason(reason) && !isPending;

  const turn = (on: boolean) => {
    startTransition(async () => {
      const exit = await switchShortLink(code, on, reason.trim());

      setError(Option.getOrNull(staffErrorKey(exit)));

      if (Exit.isSuccess(exit)) {
        setStatus(exit.value);
        setReason("");
        toast.success(on ? t("enabled") : t("disabled"));
      }
    });
  };

  return (
    <div className="flex max-w-lg flex-col gap-3">
      <ShortLinkStateView status={status} />
      {error === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>{errors(error)}</AlertDescription>
        </Alert>
      )}
      <p className="text-muted-foreground text-sm">{t("hint")}</p>
      <ReasonField value={reason} onChange={setReason} />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="destructive"
          disabled={!ready || status.disabled}
          focusableWhenDisabled
          onClick={() => {
            turn(false);
          }}
        >
          {isPending ? t("disabling") : t("disable")}
        </Button>
        <Button
          variant="outline"
          disabled={!ready || !status.disabled}
          focusableWhenDisabled
          onClick={() => {
            turn(true);
          }}
        >
          {isPending ? t("enabling") : t("enable")}
        </Button>
      </div>
    </div>
  );
};
