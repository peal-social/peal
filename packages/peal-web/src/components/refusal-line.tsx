"use client";

import { Cause, Exit } from "effect";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";

import { refusalOf } from "#api/refusals.ts";
import type { Refusal } from "#api/refusals.ts";

/** The refusal a failed call's exit carries; none for a success. */
export const refusalOfExit = (
  exit: Exit.Exit<unknown, unknown>
): Refusal | null => (Exit.isFailure(exit) ? refusalOf(exit.cause) : null);

/**
 * What a refused call says, from the `Refusals` catalogue, for a toast:
 * the words of a failed exit's refusal.
 */
export const useRefusalText = (): ((
  exit: Exit.Exit<unknown, unknown>
) => string) => {
  const t = useTranslations("Refusals");

  return (exit) => {
    const refusal = refusalOfExit(exit) ?? refusalOf(Cause.empty);

    return refusal._tag === "Unknown" ? t("unknown") : t(refusal.key);
  };
};

/**
 * Why a call to a domain model failed, announced when it appears: the
 * model's or the session's refusal in the `Refusals` catalogue, or, for an
 * answer lost on the way, that it may have gone through and that trying
 * again changes nothing twice (the caller sends the same command id).
 */
export const RefusalLine = ({
  refusal,
}: {
  readonly refusal: Refusal | null;
}) => {
  const t = useTranslations("Refusals");

  if (refusal === null) {
    return null;
  }

  return (
    <Alert variant="destructive">
      <AlertDescription>
        {refusal._tag === "Unknown" ? t("unknown") : t(refusal.key)}
      </AlertDescription>
    </Alert>
  );
};
