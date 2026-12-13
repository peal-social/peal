import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { CreditProblem } from "../CreditProblem/CreditProblem.aggregate.ts";
import { RecordCreditProblem } from "../CreditProblem/RecordCreditProblem.command.ts";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { Contracts } from "./Contracts.external.ts";
import { RequestDecided } from "./DecideRequest.command.ts";
import { LeaveToStaff } from "./LeaveToStaff.command.ts";
import { RecordApplied } from "./RecordApplied.command.ts";

/**
 * Whenever a request is decided, carry it out at the payment provider as
 * decided: set the subscription to end with its period or on the day
 * asked, under a key made from the request, subscription and end target;
 * or credit each paid invoice what goes back, then end it at once, its
 * usage to then invoiced under per-social-account pricing. Scoping the
 * provider key to the decision's subscription and parameters means a run
 * again of the same decision asks under the same key, while staff re-tying
 * a refused request to another contract gets a distinct key without
 * colliding at the provider. A credit's key names the subscription and
 * the invoice, not the request: a second request on the same contract (a
 * withdrawal after a cancellation, the same statement sent twice) finds the
 * invoice credited already and credits nothing more, and the provider
 * never credits more than is still refundable of it. A credit the
 * provider refuses is left to staff as a credit problem, and the rest goes
 * on; a change it refuses leaves the request to staff. Then the request is
 * recorded as applied, with what the provider credited.
 */
export class RequestCarrying extends Domain.Policy(
  "RequestCarrying",
  { from: ContractRequest, on: [RequestDecided] },
  {
    description:
      "Carries a decided request out at the payment provider, each credit once per subscription and invoice, then records it applied.",
  },
) {}

export const RequestCarryingLive = RequestCarrying.toLayer(
  Effect.gen(function* () {
    const contracts = yield* Contracts;
    const requests = yield* ContractRequest;
    const problems = yield* CreditProblem;

    return Effect.fn(function* ({ source, event }) {
      const requestId = source.id;
      const key = `contract-${requestId}-${event.subscriptionId}`;
      if (event.ending === "atPeriodEnd" || event.ending === "onDate") {
        const target =
          event.ending === "onDate"
            ? String(Math.floor(DateTime.toEpochMillis(event.endsAt) / 1000))
            : "period-end";
        const set = yield* contracts
          .cancelAt({
            subscriptionId: event.subscriptionId,
            at: event.ending === "onDate" ? event.endsAt : null,
            idempotencyKey: `${key}-${target}-cancel`,
          })
          .pipe(
            Effect.as(true),
            Effect.catchTag("ContractRefused", ({ code }) =>
              Effect.logError("The payment provider refused to set a subscription's end").pipe(
                Effect.annotateLogs({ requestId, code }),
                Effect.as(false),
              ),
            ),
          );
        if (!set) {
          yield* requests.send(LeaveToStaff.make({ requestId, why: "providerRefused" }));
          return;
        }
        yield* requests.send(RecordApplied.make({ requestId, refunded: null }));
        return;
      }
      const credited = yield* Effect.forEach(
        event.credits,
        ({ invoiceId, amount }) =>
          contracts
            .credit({
              invoiceId,
              amount,
              idempotencyKey: `credit-${event.subscriptionId}-${invoiceId}`,
            })
            .pipe(
              Effect.map(({ credited }) => credited),
              Effect.catchTag("CreditRefused", ({ code }) =>
                problems
                  .send(
                    RecordCreditProblem.make({
                      key: `credit:${requestId}:${invoiceId}`,
                      kind: "creditRefused",
                      amount,
                      currency: event.currency,
                      code,
                      reference: invoiceId,
                    }),
                  )
                  .pipe(Effect.as(0)),
              ),
            ),
        { concurrency: 1 },
      );
      yield* contracts.end({
        subscriptionId: event.subscriptionId,
        invoiceNow: event.invoiceNow,
        idempotencyKey: `${key}-${event.invoiceNow ? "invoice" : "no-invoice"}-end`,
      });
      const refunded = credited.reduce((sum, amount) => sum + amount, 0);
      yield* requests.send(
        RecordApplied.make({
          requestId,
          refunded: refunded > 0 ? { amount: refunded, currency: event.currency } : null,
        }),
      );
    });
  }),
);
