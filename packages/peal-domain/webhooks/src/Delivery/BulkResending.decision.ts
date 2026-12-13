import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { registeredIn, Endpoint } from "../Endpoint/Endpoint.aggregate.ts";
import { EndpointNotEnabled } from "../Endpoint/EndpointNotEnabled.rejection.ts";
import { resendSpacing } from "../Limits.ts";
import { manageWebhooks } from "../Permissions.ts";
import { Delivery } from "./Delivery.aggregate.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";
import { ResendDeliveries } from "./ResendDeliveries.command.ts";

/**
 * Resend many deliveries of one endpoint in one decision: every delivery
 * it resends commits, or none does. Each named delivery is read, so two
 * calls naming the same one resend it once.
 */
export class BulkResending extends Domain.Decision(ResendDeliveries, {
  reads: { deliveries: Delivery, endpoint: Endpoint },
  keyOf: (cmd) => ({ deliveries: [...new Set(cmd.deliveryIds)], endpoint: cmd.endpointId }),
  decide: Effect.fn(function* ({ deliveries, endpoint }, cmd) {
    yield* memberWith(manageWebhooks, cmd.workspaceId);
    const target = registeredIn(endpoint.state, cmd.endpointId, cmd.workspaceId);
    if (target._tag !== "Registered") return yield* target;
    if (target.listing.status._tag !== "Enabled")
      return yield* EndpointNotEnabled.make({ endpointId: cmd.endpointId });

    const spacing = Duration.toMillis(resendSpacing);
    const all: ReadonlyArray<Domain.Decision.Read<typeof Delivery>> =
      "state" in deliveries ? [deliveries] : deliveries;
    return all
      .values()
      .filter(
        (delivery) =>
          delivery.state._tag === "Open" &&
          delivery.state.endpointId === cmd.endpointId &&
          !delivery.state.expired &&
          delivery.state.status._tag !== "Pending",
      )
      .map((delivery, position) =>
        delivery.record(
          DeliveryResent.make({
            deliveryId: delivery.id,
            run: delivery.state._tag === "Open" ? delivery.state.run + 1 : 1,
            delayMillis: position * spacing,
          }),
        ),
      )
      .toArray();
  }),
  reply: (_, events) => ({ resent: events.map((event) => event.deliveryId) }),
}) {}
