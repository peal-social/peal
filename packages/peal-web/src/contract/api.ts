import { DateTime, Effect, Schedule, Schema } from "effect";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { BillingApi, inWorkspace } from "#api/domain.ts";

import type { FunctionKind } from "./form.ts";

// The contract functions as the pages call them: anyone's request from the
// form and the link emailed to its address (peal-server's
// `Billing/ContractRoutes.ts`, plain routes on the app's origin, which
// src/proxy.ts forwards), and a member's own in their session, through the
// billing model's commands, applied by themselves and read back from its
// `ContractRequests` view.

/** A refusal of a route, by its kind; `Unavailable` when no answer came. */
export class ContractRefused extends Schema.TaggedError<ContractRefused>()(
  "ContractRefused",
  { kind: Schema.String }
) {}

const RefusalSchema = Schema.Struct({ _tag: Schema.String });

const decodeRefusal = Schema.decodeUnknownOption(RefusalSchema);

const post = <A>(
  path: string,
  body: Readonly<Record<string, string | null>>,
  answer: Schema.Codec<A, unknown>,
  headers: Readonly<Record<string, string>> = {}
) =>
  Effect.gen(function* posted() {
    const response = yield* Effect.tryPromise({
      catch: () => new ContractRefused({ kind: "Unavailable" }),
      try: async () => {
        const answered = await fetch(
          new URL(path, globalThis.location.origin),
          {
            body: JSON.stringify(body),
            headers: { "content-type": "application/json", ...headers },
            method: "POST",
          }
        );

        const json: unknown = await answered.json().catch(() => null);

        return { json, status: answered.status };
      },
    });

    if (response.status >= 400) {
      const refusal = decodeRefusal(response.json);

      return yield* new ContractRefused({
        kind: refusal._tag === "Some" ? refusal.value._tag : "Unavailable",
      });
    }

    return yield* Schema.decodeUnknownEffect(answer)(response.json).pipe(
      Effect.mapError(() => new ContractRefused({ kind: "Unavailable" }))
    );
  });

const Instant = Schema.String;

const MoneySchema = Schema.Struct({
  amount: Schema.Number,
  currency: Schema.String,
});

const ReceivedSchema = Schema.Struct({ receivedAt: Instant });

/** What a request from the link became, as the route answers it. */
export const OutcomeSchema = Schema.Struct({
  kind: Schema.Literals(["cancellation", "withdrawal"]),
  status: Schema.String,
  receivedAt: Instant,
  desiredAt: Schema.NullOr(Instant),
  effectiveAt: Schema.NullOr(Instant),
  refunded: Schema.NullOr(MoneySchema),
  refusal: Schema.NullOr(Schema.String),
});

export type Outcome = typeof OutcomeSchema.Type;

/** The request a link opens, with the contracts its address manages. */
export const PreviewSchema = Schema.Struct({
  kind: Schema.Literals(["cancellation", "withdrawal"]),
  receivedAt: Instant,
  desiredAt: Schema.NullOr(Instant),
  contracts: Schema.Array(
    Schema.Struct({
      workspaceId: Schema.String,
      workspaceName: Schema.String,
      plan: Schema.String,
    })
  ),
});

export type Preview = typeof PreviewSchema.Type;

/** Sends the form's request; answers when it was received. */
export const sendRequest = (
  request: {
    readonly kind: FunctionKind;
    readonly name: string;
    readonly email: string;
    readonly contract: string | null;
    readonly desiredOn: string | null;
    readonly locale: "en" | "fr";
  },
  captchaHeaders: Readonly<Record<string, string>>
) =>
  post("/api/contract-requests", request, ReceivedSchema, captchaHeaders).pipe(
    Effect.map(({ receivedAt }) => new Date(receivedAt))
  );

/** The request the emailed link names. */
export const previewRequest = (token: string) =>
  post("/api/contract-requests/preview", { token }, PreviewSchema);

/** Applies the request the link names to one of its address's contracts. */
export const confirmRequest = (token: string, workspaceId: string) =>
  post("/api/contract-requests/confirm", { token, workspaceId }, OutcomeSchema);

/** Where the request the link names stands. */
export const requestStatus = (token: string) =>
  post("/api/contract-requests/status", { token }, OutcomeSchema);

/** A request's id, drawn in the browser, so a lost answer sent again is the same request. */
export const newRequestId = (): string => crypto.randomUUID();

/**
 * A member's own request, in their session: `CancelContract` or
 * `WithdrawContract` on the paying workspace, sent once under the request's
 * id. Answers when it was received.
 */
export const sendMemberRequest = domainRuntime.fn(
  (input: {
    readonly kind: FunctionKind;
    readonly workspaceId: string;
    readonly requestId: string;
    readonly desiredOn: string | null;
  }) =>
    BillingApi.Client.pipe(
      Effect.flatMap((billing) =>
        sendOnce(
          (commandId) =>
            input.kind === "cancellation"
              ? billing.CancelContract(
                  {
                    customerId: WorkspaceId.make(input.workspaceId),
                    desiredAt:
                      input.desiredOn === null
                        ? null
                        : DateTime.add(
                            DateTime.makeUnsafe(`${input.desiredOn}T00:00:00Z`),
                            { days: 1 }
                          ),
                    requestId: ContractRequestId.make(input.requestId),
                  },
                  { ...inWorkspace(input.workspaceId), commandId }
                )
              : billing.WithdrawContract(
                  {
                    customerId: WorkspaceId.make(input.workspaceId),
                    requestId: ContractRequestId.make(input.requestId),
                  },
                  { ...inWorkspace(input.workspaceId), commandId }
                ),
          `contract:${input.requestId}`
        )
      ),
      Effect.map(({ reply }) => DateTime.toDate(reply.receivedAt))
    )
);

const settledStatuses: ReadonlySet<string> = new Set([
  "applied",
  "refused",
  "leftToStaff",
  "closed",
]);

/**
 * What became of a member's request, as the billing model's
 * `ContractRequests` view says it: read again every half second, for ten
 * seconds at most, until settled; null while it has not shown there.
 */
export const memberRequestLine = domainRuntime.fn(
  (input: { readonly workspaceId: string; readonly requestId: string }) =>
    BillingApi.Client.pipe(
      Effect.flatMap((billing) =>
        billing.ContractRequests.get(
          WorkspaceId.make(input.workspaceId),
          inWorkspace(input.workspaceId)
        ).pipe(
          Effect.map((view) => view?.requests[input.requestId] ?? null),
          Effect.repeat({
            schedule: Schedule.spaced("500 millis"),
            times: 20,
            until: (line) => line !== null && settledStatuses.has(line.status),
          })
        )
      )
    )
);
