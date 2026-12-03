import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ContractRequestId } from "./ContractRequest.id.ts";

/**
 * The form's request names an address that manages a contract's billing,
 * but nothing in it shows its sender holds that contract: the link emailed
 * to the address applies it, until `until`. A stranger who knows the
 * address ends nothing.
 */
export class ConfirmationAwaited extends Domain.Event("ConfirmationAwaited", {
  until: Schema.DateTimeUtc,
}) {}

/** Wait for the form's sender to follow the link emailed to them. Sent by the matching; never refused. */
export class AwaitConfirmation extends Domain.Command(
  "AwaitConfirmation",
  {
    input: { requestId: ContractRequestId, until: Schema.DateTimeUtc },
    events: [ConfirmationAwaited],
  },
  { description: "Waits for a form's sender to follow the link emailed to them. Never refused." },
) {}
