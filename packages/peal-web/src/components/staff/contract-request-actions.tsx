"use client";

import { Exit, Option } from "effect";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import { toast } from "peal-ui/components/toast";
import { useId, useRef, useState, useTransition } from "react";

import { isReason, ReasonField } from "#components/staff/reason-field.tsx";
import { useRouter } from "#i18n/navigation.ts";
import { newCommandId, settleContractRequest } from "#staff/actions.ts";
import { staffErrorKey } from "#staff/errors.ts";
import type { StaffErrorKey } from "#staff/errors.ts";

/**
 * What staff do with a request to cancel or withdraw that waits for them:
 * apply it to the contract of the paying workspace they found its sender
 * holds (as of when it was received; its sender is told what became of
 * it), or close it without applying it. Each with a reason, which the
 * staff's log keeps, under a command id made for the intent.
 */
export const ContractRequestActions = ({
  customerId,
  requestId,
}: {
  readonly customerId: string | null;
  readonly requestId: string;
}) => {
  const t = useTranslations("Staff.contractRequests");
  const errors = useTranslations("Staff.errors");
  const router = useRouter();
  const id = useId();
  const [workspace, setWorkspace] = useState(customerId ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<StaffErrorKey | null>(null);
  const [isPending, startTransition] = useTransition();
  const applying = useRef(newCommandId());
  const closing = useRef(newCommandId());

  const settle = (action: "apply" | "close") => {
    setError(null);

    startTransition(async () => {
      const done =
        action === "apply"
          ? await settleContractRequest(
              {
                action,
                customerId: workspace.trim(),
                reason: reason.trim(),
                requestId,
              },
              applying.current
            )
          : await settleContractRequest(
              { action, reason: reason.trim(), requestId },
              closing.current
            );

      if (Exit.isSuccess(done)) {
        toast.success(t(action === "apply" ? "applied" : "closed"));
        router.refresh();

        return;
      }

      setError(Option.getOrNull(staffErrorKey(done)));
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>{t("workspace")}</Label>
        <Input
          id={id}
          value={workspace}
          autoComplete="off"
          onChange={(event) => {
            setWorkspace(event.target.value);
          }}
        />
      </div>
      <ReasonField value={reason} onChange={setReason} />
      {error === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>{errors(error)}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={isPending || !isReason(reason) || workspace.trim() === ""}
          onClick={() => {
            settle("apply");
          }}
        >
          {t("apply")}
        </Button>
        <Button
          variant="outline"
          disabled={isPending || !isReason(reason)}
          onClick={() => {
            settle("close");
          }}
        >
          {t("close")}
        </Button>
      </div>
    </div>
  );
};
