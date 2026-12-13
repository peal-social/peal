import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Customer } from "../Customer/Customer.aggregate.ts";
import type { CustomerState } from "../Customer/CustomerState.ts";
import { entitles } from "../Customer/Subscription.ts";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { Contracts } from "./Contracts.external.ts";
import { DecideRequest } from "./DecideRequest.command.ts";
import { RequestReceived } from "./RequestReceived.event.ts";
import { RequestTied } from "./RequestTied.event.ts";

const millis = DateTime.toEpochMillis;

/**
 * The subscription a request received at `receivedAt` is about: of those
 * that started by then, the one that gives its plan, else the latest. A
 * subscription that started after it is another contract, which the
 * request never spoke of.
 */
export const contractOf = (customer: CustomerState, receivedAt: DateTime.Utc) => {
  const started = Object.entries(customer.subscriptions)
    .filter(
      ([, subscription]) =>
        subscription.startedAt === null || millis(subscription.startedAt) <= millis(receivedAt),
    )
    .toSorted(([, a], [, b]) => millis(b.at) - millis(a.at));
  return started.find(([, { status }]) => entitles(status)) ?? started[0];
};

/**
 * Whenever a request names its contract (a member's as it comes, a form's
 * once tied), read the subscription from the payment provider and decide
 * the request on it, as of when it was received. The decision is kept
 * before the provider is asked to change anything.
 */
export class RequestDeciding extends Domain.Policy(
  "RequestDeciding",
  { from: ContractRequest, on: [RequestReceived, RequestTied] },
  {
    description:
      "Reads a request's subscription from the payment provider and decides the request on it.",
  },
) {}

export const RequestDecidingLive = RequestDeciding.toLayer(
  Effect.gen(function* () {
    const contracts = yield* Contracts;
    const customers = yield* Customer;
    const requests = yield* ContractRequest;

    return Effect.fn(function* ({ source, event }) {
      const customerId: WorkspaceId | null = event.customerId;
      if (customerId === null) return;
      const customer = yield* customers.get(Customer.ref(customerId));
      const found = contractOf(customer, event.receivedAt);
      if (found === undefined) {
        yield* requests.send(DecideRequest.make({ requestId: source.id, contract: null }));
        return;
      }
      const [subscriptionId, { plan }] = found;
      const facts = yield* contracts.describe({ subscriptionId });
      yield* requests.send(
        DecideRequest.make({ requestId: source.id, contract: { subscriptionId, plan, facts } }),
      );
    });
  }),
);
