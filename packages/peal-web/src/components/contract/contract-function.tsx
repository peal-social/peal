"use client";

import { useAtomSet } from "@effect/atom-react";
import { Cause, DateTime, Effect, Exit, Option, Predicate } from "effect";
import { useLocale } from "next-intl";
import { desiredDayHorizonDays } from "peal-domain-billing/Contract/Rules";
import { useRef, useState, useTransition } from "react";

import { useCaptcha } from "#components/auth/turnstile-field.tsx";
import { ContractFunctionView } from "#components/contract/contract-function-view.tsx";
import {
  memberRequestLine,
  newRequestId,
  sendMemberRequest,
  sendRequest,
} from "#contract/api.ts";
import { errorOfTag, invalidFields } from "#contract/form.ts";
import type {
  FunctionError,
  FunctionKind,
  FunctionStep,
  FunctionValues,
  InvalidField,
} from "#contract/form.ts";

interface ContractFunctionProps {
  readonly captchaSiteKey: string | null;
  readonly kind: FunctionKind;
  /** The signed-in member, whose name and address prefill the rubrics. */
  readonly signedIn: { readonly email: string; readonly name: string } | null;
  /** The paying workspace the billing page sent the member here for: the request goes in their session. */
  readonly workspaceId: string | null;
}

const form: FunctionStep = { _tag: "form" };

const dayMs = 86_400_000;

const today = () => new Date().toISOString().slice(0, 10);

// The latest day a cancellation may ask its contract to end.
const latest = () =>
  new Date(Date.now() + desiredDayHorizonDays * dayMs)
    .toISOString()
    .slice(0, 10);

const tagOf = <A, E>(exit: Exit.Exit<A, E>): string =>
  Exit.isSuccess(exit)
    ? ""
    : Cause.findErrorOption(exit.cause).pipe(
        Option.map((failure) => {
          if (
            Predicate.isTagged(failure, "ContractRefused") &&
            Predicate.hasProperty(failure, "kind")
          ) {
            return String(failure.kind);
          }

          return Predicate.hasProperty(failure, "_tag")
            ? String(failure._tag)
            : "Unavailable";
        }),
        Option.getOrElse(() => "Unavailable")
      );

/**
 * The function to cancel a contract or to withdraw from one, for anyone.
 * Signed out, or without a workspace named, it sends the form's request,
 * which the server acknowledges by email. A member the billing page sent
 * here for their paying workspace finds their name and address filled
 * in, and their request goes in their session: received at once, then
 * applied by itself, which the page waits a little to say.
 */
export const ContractFunction = ({
  captchaSiteKey,
  kind,
  signedIn,
  workspaceId,
}: ContractFunctionProps) => {
  const locale = useLocale();
  const sendMember = useAtomSet(sendMemberRequest, { mode: "promiseExit" });
  const readLine = useAtomSet(memberRequestLine, { mode: "promiseExit" });
  const [step, setStep] = useState<FunctionStep>(form);
  const [error, setError] = useState<FunctionError | null>(null);
  const [invalid, setInvalid] = useState<readonly InvalidField[]>([]);
  const [isPending, startTransition] = useTransition();
  // One request, sent again under the same id when its answer was lost.
  const requestId = useRef(newRequestId());

  const [values, setValues] = useState<FunctionValues>({
    contract: "",
    desiredOn: "",
    email: signedIn?.email ?? "",
    name: signedIn?.name ?? "",
  });

  const inSession = signedIn !== null && workspaceId !== null;
  const captcha = useCaptcha(inSession ? null : captchaSiteKey);

  const toSummary = () => {
    const refused = invalidFields(values, inSession);

    setInvalid(refused);
    setError(null);

    if (refused.length === 0) {
      setStep({ _tag: "summary" });
    }
  };

  const notifyInSession = async (
    customerId: string
  ): Promise<FunctionError | null> => {
    const sent = await sendMember({
      desiredOn:
        kind === "cancellation" && values.desiredOn !== ""
          ? values.desiredOn
          : null,
      kind,
      requestId: requestId.current,
      workspaceId: customerId,
    });

    if (!Exit.isSuccess(sent)) {
      return errorOfTag(tagOf(sent));
    }

    // Applied once the payment provider answered: a few seconds, read again until then.
    const read = await readLine({
      requestId: requestId.current,
      workspaceId: customerId,
    });

    const line = Exit.isSuccess(read) ? read.value : null;

    if (line?.status === "applied") {
      setStep(
        kind === "cancellation"
          ? {
              _tag: "cancelled",
              endsAt:
                line.endsAt === null
                  ? new Date()
                  : DateTime.toDate(line.endsAt),
            }
          : { _tag: "withdrawn", refunded: line.refunded }
      );

      return null;
    }

    if (
      line?.status === "refused" ||
      line?.status === "leftToStaff" ||
      line?.status === "closed"
    ) {
      setStep({ _tag: "refused", refusal: line.refusal ?? "other" });

      return null;
    }

    setStep({ _tag: "pending", receivedAt: sent.value });

    return null;
  };

  const notifyFromForm = async (): Promise<FunctionError | null> => {
    const contract = values.contract.trim();

    const received = await Effect.runPromiseExit(
      sendRequest(
        {
          contract: contract === "" ? null : contract,
          desiredOn:
            kind === "cancellation" && values.desiredOn !== ""
              ? values.desiredOn
              : null,
          email: values.email.trim(),
          kind,
          locale: locale === "fr" ? "fr" : "en",
          name: values.name.trim(),
        },
        captcha.headers
      )
    );

    // The token is spent, whatever the answer.
    captcha.reset();

    if (Exit.isSuccess(received)) {
      setStep({ _tag: "received", receivedAt: received.value });

      return null;
    }

    return errorOfTag(tagOf(received));
  };

  const notify = () => {
    setError(null);

    startTransition(async () => {
      setError(
        inSession && workspaceId !== null
          ? await notifyInSession(workspaceId)
          : await notifyFromForm()
      );
    });
  };

  return (
    <ContractFunctionView
      captcha={captcha.widget}
      error={error}
      invalid={invalid}
      inSession={inSession}
      kind={kind}
      latest={latest()}
      pending={isPending}
      ready={captcha.ready}
      signedInAs={signedIn?.email ?? null}
      step={step}
      today={today()}
      values={values}
      onBack={() => {
        setError(null);
        setStep(form);
      }}
      onChange={setValues}
      onContinue={toSummary}
      onNotify={notify}
    />
  );
};
