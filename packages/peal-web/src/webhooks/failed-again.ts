import { DateTime } from "effect";
import { maxResend } from "peal-domain-webhooks/Limits";

/**
 * The deliveries "send all failed again" names, of those a page of an
 * endpoint's failed deliveries lists: oldest first, `maxResend` at most.
 * A resend is a new run of the same delivery, so each event's delivery is
 * listed once, whatever was sent again before.
 */
export const failedToSendAgain = (
  deliveries: readonly {
    readonly createdAt: DateTime.Utc;
    readonly deliveryId: string;
    readonly status: string;
  }[]
): readonly string[] =>
  deliveries
    .filter(({ status }) => status === "failed")
    .toSorted(
      (a, b) =>
        DateTime.toEpochMillis(a.createdAt) -
          DateTime.toEpochMillis(b.createdAt) ||
        a.deliveryId.localeCompare(b.deliveryId)
    )
    .slice(0, maxResend)
    .map(({ deliveryId }) => deliveryId);
