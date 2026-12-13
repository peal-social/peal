import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { registeredIn, Endpoint } from "../Endpoint/Endpoint.aggregate.ts";
import { EndpointNotEnabled } from "../Endpoint/EndpointNotEnabled.rejection.ts";
import { manageWebhooks } from "../Permissions.ts";
import { Delivery } from "./Delivery.aggregate.ts";
import { DeliveryNotFound } from "./DeliveryNotFound.rejection.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";
import { DeliveryPending, ResendDelivery } from "./ResendDelivery.command.ts";

/** Resend one delivery, read with its endpoint, which must be the workspace's and enabled. */
export class Resending extends Domain.Decision(ResendDelivery, {
  reads: { delivery: Delivery, endpoint: Endpoint },
  keyOf: (cmd) => ({ delivery: cmd.deliveryId, endpoint: cmd.endpointId }),
  decide: Effect.fn(function* ({ delivery, endpoint }, cmd) {
    yield* memberWith(manageWebhooks, cmd.workspaceId);
    const target = registeredIn(endpoint.state, cmd.endpointId, cmd.workspaceId);
    if (target._tag !== "Registered") return yield* target;
    const s = delivery.state;
    if (s._tag !== "Open" || s.endpointId !== cmd.endpointId || s.expired) {
      return yield* DeliveryNotFound.make({ deliveryId: cmd.deliveryId });
    }
    if (target.listing.status._tag !== "Enabled")
      return yield* EndpointNotEnabled.make({ endpointId: cmd.endpointId });
    if (s.status._tag === "Pending")
      return yield* DeliveryPending.make({ deliveryId: cmd.deliveryId });

    return [
      delivery.record(
        DeliveryResent.make({ deliveryId: cmd.deliveryId, run: s.run + 1, delayMillis: 0 }),
      ),
    ];
  }),
}) {}
