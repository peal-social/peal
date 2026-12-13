import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { entitles } from "../Customer/Subscription.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AwaitConfirmation } from "./AwaitConfirmation.command.ts";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { Holders } from "./Holders.external.ts";
import { LeaveToStaff } from "./LeaveToStaff.command.ts";
import { RequestReceived } from "./RequestReceived.event.ts";
import { confirmationLifetime } from "./Rules.ts";
import { SealedIdentity } from "./Sender.ts";

/**
 * Whenever a request comes from the form, look for the contract its sender
 * holds: when the address signs in to an account that manages the billing
 * of a workspace paying for a subscription, the request waits for the link
 * emailed there, for `confirmationLifetime`; otherwise it waits for staff.
 * Nothing in the form's answer told either.
 */
export class RequestMatching extends Domain.Policy(
  "RequestMatching",
  { from: ContractRequest, on: [RequestReceived] },
  {
    description:
      "Matches a request from the form to the contracts its address manages, or leaves it to staff.",
  },
) {}

export const RequestMatchingLive = RequestMatching.toLayer(
  Effect.gen(function* () {
    const holders = yield* Holders;
    const workspaces = yield* Workspace;
    const customers = yield* Customer;
    const requests = yield* ContractRequest;
    const vault = yield* Domain.Vault;

    return Effect.fn(function* ({ source, event }) {
      if (event.channel !== "form" || event.sender === null) return;
      const identity = yield* vault.open(SealedIdentity, event.sender.identity).pipe(Effect.orDie);
      // Forgotten already: no address left to look for.
      if (Option.isNone(identity)) {
        yield* requests.send(LeaveToStaff.make({ requestId: source.id, why: "unmatched" }));
        return;
      }
      const { workspaceIds } = yield* holders.managedBy({ email: identity.value.email });
      const held = yield* Effect.forEach(
        workspaceIds,
        (workspaceId) =>
          Effect.gen(function* () {
            const { customerId } = yield* workspaces.get(Workspace.ref(workspaceId));
            // Only the paying workspace's members manage its contract.
            if (customerId !== workspaceId) return false;
            const customer = yield* customers.get(Customer.ref(customerId));

            return Object.values(customer.subscriptions).some(({ status }) => entitles(status));
          }),
        { concurrency: 1 },
      );
      yield* requests.send(
        held.some(Boolean)
          ? AwaitConfirmation.make({
              requestId: source.id,
              until: DateTime.addDuration(event.receivedAt, confirmationLifetime),
            })
          : LeaveToStaff.make({ requestId: source.id, why: "unmatched" }),
      );
    });
  }),
);
