import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { Money, Refusal, RequestKind } from "./Request.ts";
import { OpenedSender } from "./Sender.ts";

/**
 * What a form's request became, as its acknowledgement says: waiting for
 * its sender's link (`confirm`), for a person (`review`), applied
 * (`cancelled`, `withdrawn`), or refused, by the refusal.
 */
export const Acknowledged = Schema.Literals([
  "confirm",
  "review",
  "cancelled",
  "withdrawn",
  ...Refusal.literals,
]);
export type Acknowledged = typeof Acknowledged.Type;

/**
 * The acknowledgement of a form's request, on a durable medium, to the
 * address its sender gave, in their language: when it was received, what it
 * said, and what became of it (Code de la consommation L215-1-1, L221-21).
 * For `confirm` the server writes the link that applies it, signed for this
 * request. The server's adapter renders it with peal-emails and sends it.
 */
export class RequestMail extends Domain.ExternalSystem(
  "RequestMail",
  {
    acknowledge: {
      args: {
        requestId: ContractRequestId,
        kind: RequestKind,
        sender: OpenedSender,
        receivedAt: Schema.DateTimeUtc,
        desiredAt: Schema.NullOr(Schema.DateTimeUtc),
        outcome: Acknowledged,
        effectiveAt: Schema.NullOr(Schema.DateTimeUtc),
        refunded: Schema.NullOr(Money),
      },
      success: Schema.Struct({}),
    },
  },
  { description: "Acknowledges a request from the form to the address its sender gave." },
) {}
