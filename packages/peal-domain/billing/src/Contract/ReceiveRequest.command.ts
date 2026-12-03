import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { BillingOff } from "../Customer/BillingOff.rejection.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { Received } from "./CancelContract.command.ts";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { DesiredDayTooFar } from "./DesiredDayTooFar.rejection.ts";
import { RequestKind } from "./Request.ts";
import { RequestReceived } from "./RequestReceived.event.ts";
import { Sender } from "./Sender.ts";

/** What the sender wrote was not sealed under this request's own key. */
export class ForeignSeal extends Domain.Rejection(
  "ForeignSeal",
  {},
  {
    httpApiStatus: 400,
    description: "The sender's details must be sealed under the request's own key.",
  },
) {}

/**
 * Receive a request to cancel or withdraw from the form anyone reaches
 * without signing in: the server sends it once its captcha and rate limit
 * passed, under an id it draws. Recorded with the moment it came and what
 * its sender wrote, and nothing else is answered: not whether the address
 * holds a contract. It is then matched by itself, and its sender
 * acknowledged by email. What the sender wrote comes sealed under the
 * request's own key (`senderSubject`). The same request sent again records nothing.
 */
export class ReceiveRequest extends Domain.Command(
  "ReceiveRequest",
  {
    middleware: [Pricing],
    input: {
      requestId: ContractRequestId,
      kind: RequestKind,
      sender: Sender,
      /** For a cancellation, when the contract should end, if they said. */
      desiredAt: Schema.NullOr(Schema.DateTimeUtc),
    },
    events: [RequestReceived],
    rejects: [BillingOff, DesiredDayTooFar, ForeignSeal],
    reply: Received,
  },
  {
    description:
      "Receives a request to cancel or withdraw from the form anyone reaches, and answers when it came. In process only.",
  },
) {}
