"use client";

import { Cause, Effect, Exit, Option } from "effect";
import { useEffect, useState, useTransition } from "react";

import { ContractConfirmationView } from "#components/contract/contract-confirmation-view.tsx";
import type { ConfirmationState } from "#components/contract/contract-confirmation-view.tsx";
import {
  confirmRequest,
  previewRequest,
  requestStatus,
} from "#contract/api.ts";
import type { ContractRefused } from "#contract/api.ts";

const kindOf = <A,>(exit: Exit.Exit<A, ContractRefused>): string =>
  Exit.isSuccess(exit)
    ? ""
    : Cause.findErrorOption(exit.cause).pipe(
        Option.map(({ kind }) => kind),
        Option.getOrElse(() => "Unavailable")
      );

/**
 * The page behind the link emailed to a request's address. The token goes
 * in a request's body, never in a path the server would log. Applying
 * takes the person's click: a mail scanner that opens the link applies
 * nothing. A link opened again once used shows what became of its request.
 */
export const ContractConfirmation = ({
  token,
}: {
  readonly token: string | null;
}) => {
  const [pending, setPending] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [, startTransition] = useTransition();

  const [state, setState] = useState<ConfirmationState>(
    token === null ? { _tag: "missing" } : { _tag: "loading" }
  );

  useEffect(() => {
    let current = true;

    const open = async () => {
      if (token === null) {
        return;
      }

      const found = await Effect.runPromiseExit(previewRequest(token));

      if (Exit.isSuccess(found)) {
        if (current) {
          setState({ _tag: "choosing", preview: found.value });
        }

        return;
      }

      // Used already, or waiting for nothing: what became of it, if the link names one.
      const status = await Effect.runPromiseExit(requestStatus(token));

      if (current) {
        setState(
          // A link past its 30 days opens nothing.
          Exit.isSuccess(status) &&
            status.value.status !== "awaitingConfirmation"
            ? { _tag: "done", outcome: status.value }
            : { _tag: kindOf(found) === "Unavailable" ? "failed" : "notFound" }
        );
      }
    };

    void open();

    return () => {
      current = false;
    };
  }, [token]);

  const apply = (workspaceId: string) => {
    if (token === null) {
      return;
    }

    setPending(workspaceId);
    setUnavailable(false);

    startTransition(async () => {
      const done = await Effect.runPromiseExit(
        confirmRequest(token, workspaceId)
      );

      setPending(null);

      if (Exit.isSuccess(done)) {
        setState({ _tag: "done", outcome: done.value });
      } else if (kindOf(done) === "Unavailable") {
        // Nothing changed that the page knows of: the link still works.
        setUnavailable(true);
      } else {
        setState({ _tag: "notFound" });
      }
    });
  };

  return (
    <ContractConfirmationView
      pending={pending}
      state={state}
      unavailable={unavailable}
      onApply={apply}
    />
  );
};
