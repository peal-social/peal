import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryId } from "../Delivery/Delivery.id.ts";
import { EndpointId } from "./Endpoint.id.ts";
import { EndpointListed } from "./EndpointListed.event.ts";

/** Every attempt to the endpoint has failed since `since`. */
export class EndpointFailing extends Domain.Event("EndpointFailing", {
  since: Schema.DateTimeUtc,
}) {}

/** An attempt went through again: the failures are forgotten. */
export class EndpointRecovered extends Domain.Event("EndpointRecovered", {}) {}

/**
 * Peal disabled the endpoint: its attempts failed for five days
 * (`failing`), or its receiver answered 410 Gone (`gone`). Recorded once,
 * while it was enabled; the notifications model tells the members who
 * manage webhooks, always by email.
 */
export class EndpointDisabled extends Domain.Event("EndpointDisabled", {
  workspaceId: WorkspaceId,
  reason: Schema.Literals(["failing", "gone"]),
  at: Schema.DateTimeUtc,
}) {}

/**
 * A delivery to the endpoint failed for good while it stays enabled.
 * Recorded once per endpoint and UTC day: the notifications model tells
 * the members who manage webhooks, as their preference says.
 */
export class DeliveriesFailing extends Domain.Event("DeliveriesFailing", {
  workspaceId: WorkspaceId,
  day: Schema.String,
  deliveryId: DeliveryId,
}) {}

/**
 * What an attempt says of its endpoint: `succeeded`, `failed`, `gone`
 * (410), or `unsigned` (nothing could be signed or sent); `final` when the
 * delivery failed for good with it.
 */
export const Verdict = Schema.Literals(["succeeded", "failed", "gone", "unsigned"]);
export type Verdict = typeof Verdict.Type;

/**
 * Report an attempt to its endpoint. Sent by the `Health` policy for each
 * attempt recorded; it reports a fact, so it is never refused, and one
 * reported twice changes nothing more. `Reporting` decides it with the
 * workspace's roster, which hears of a disabled endpoint at once.
 */
export class ReportAttempt extends Domain.Command(
  "ReportAttempt",
  {
    input: {
      endpointId: EndpointId,
      workspaceId: WorkspaceId,
      deliveryId: DeliveryId,
      at: Schema.DateTimeUtc,
      verdict: Verdict,
      final: Schema.Boolean,
    },
    events: [
      EndpointFailing,
      EndpointRecovered,
      EndpointDisabled,
      DeliveriesFailing,
      EndpointListed,
    ],
  },
  { description: "Records what an attempt says of its endpoint: working, failing, or to disable." },
) {}
