import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Announcements } from "../Announcements.ts";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { ConfirmationAwaited } from "./AwaitConfirmation.command.ts";
import { ClaimAcknowledgement } from "./ClaimAcknowledgement.command.ts";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { RequestRefused } from "./DecideRequest.command.ts";
import { RequestLeftToStaff } from "./LeaveToStaff.command.ts";
import { LeaveToStaff } from "./LeaveToStaff.command.ts";
import { Recipient } from "./Recipient.aggregate.ts";
import { RequestApplied } from "./RecordApplied.command.ts";
import { type Acknowledged, RequestMail } from "./RequestMail.external.ts";
import { SealedIdentity } from "./Sender.ts";

/**
 * Whenever a request moves on, tell whom it concerns: a form's sender, by
 * email to the address they gave, that it waits for their link, waits for a
 * person, was applied or was refused; and, once applied, the members who
 * manage billing in each workspace the customer pays for, through their
 * notices, which confirm the end and its date (and what goes back) on a
 * durable medium. Keyed by the event: told twice, each is told once.
 */
export class RequestTelling extends Domain.Policy(
  "RequestTelling",
  {
    from: ContractRequest,
    on: [ConfirmationAwaited, RequestLeftToStaff, RequestApplied, RequestRefused],
  },
  {
    description:
      "Acknowledges a form's request to its sender, and tells the members who manage billing of an applied one.",
  },
) {}

export const RequestTellingLive = RequestTelling.toLayer(
  Effect.gen(function* () {
    const requests = yield* ContractRequest;
    const customers = yield* Customer;
    const mail = yield* RequestMail;
    const announcements = yield* Announcements;
    const recipients = yield* Recipient;
    const vault = yield* Domain.Vault;

    return Effect.fn(function* ({ source, event, envelope }) {
      const request = yield* requests.get(ContractRequest.ref(source.id));
      const { kind, receivedAt, sender } = request;
      if (request.channel === "form" && sender !== null && kind !== null && receivedAt !== null) {
        let outcome: Acknowledged;
        if (event._tag === "ConfirmationAwaited") {
          outcome = "confirm";
        } else if (event._tag === "RequestLeftToStaff") {
          outcome = "review";
        } else if (event._tag === "RequestRefused") {
          outcome = event.refusal;
        } else {
          outcome = kind === "cancellation" ? "cancelled" : "withdrawn";
        }
        // What the sender wrote, unless forgotten already: then nobody is written to.
        const identity = yield* vault.open(SealedIdentity, sender.identity).pipe(Effect.orDie);
        // At most five acknowledgements a day to one address: past them, nothing is sent, and a
        // request that needed its link is left to staff.
        const claimed = yield* recipients
          .send(
            ClaimAcknowledgement.make({
              recipient: sender.recipient,
              claim: `${source.id}:${outcome}`,
            }),
          )
          .pipe(
            Effect.as(true),
            Effect.catchTag("AcknowledgementsWithheld", () =>
              (outcome === "confirm"
                ? requests.send(LeaveToStaff.make({ requestId: source.id, why: "withheld" }))
                : Effect.void
              ).pipe(Effect.as(false)),
            ),
          );
        if (claimed && Option.isSome(identity))
          yield* mail.acknowledge({
            requestId: source.id,
            kind,
            sender: { ...identity.value, locale: sender.locale },
            receivedAt,
            desiredAt: request.desiredAt,
            outcome,
            effectiveAt: event._tag === "RequestApplied" ? event.effectiveAt : null,
            refunded: event._tag === "RequestApplied" ? event.refunded : null,
          });
      }
      if (event._tag !== "RequestApplied") return;
      const customer = yield* customers.get(Customer.ref(event.customerId));
      const told = customer.workspaces.length > 0 ? customer.workspaces : [event.customerId];
      const eventId = `${envelope.stream}:${envelope.seq}`;
      yield* Effect.forEach(
        told,
        (workspaceId) =>
          announcements.announce(
            event.kind === "cancellation"
              ? {
                  _tag: "SubscriptionCancelled",
                  eventId,
                  workspaceId,
                  occurredAt: envelope.at,
                  plan: event.plan,
                  endsAt: event.effectiveAt,
                }
              : {
                  _tag: "SubscriptionWithdrawn",
                  eventId,
                  workspaceId,
                  occurredAt: envelope.at,
                  plan: event.plan,
                  refunded: event.refunded ?? {
                    amount: 0,
                    currency: request.decision?.currency ?? "usd",
                  },
                  withdrawnAt: event.effectiveAt,
                },
          ),
        { concurrency: 1, discard: true },
      );
    });
  }),
);
