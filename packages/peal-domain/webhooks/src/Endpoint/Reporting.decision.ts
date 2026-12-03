import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import { disableAfterFailingFor } from "../Limits.ts";
import { Endpoint } from "./Endpoint.aggregate.ts";
import { EndpointListed } from "./EndpointListed.event.ts";
import type { Listing } from "./Listing.ts";
import {
  DeliveriesFailing,
  EndpointDisabled,
  EndpointFailing,
  EndpointRecovered,
  ReportAttempt,
} from "./ReportAttempt.command.ts";
import { Roster } from "./Roster.aggregate.ts";

/** The UTC day of an instant, `2026-11-30`. */
const dayOf = (at: DateTime.Utc): string => DateTime.formatIso(at).slice(0, 10);

/**
 * What an attempt says of its endpoint, decided with the roster so a
 * disabled endpoint hears nothing more at once:
 *
 * - A success forgets the failures.
 * - A failure while enabled starts counting, or, when every attempt has
 *   failed for `disableAfterFailingFor`, disables the endpoint.
 * - 410 Gone disables it at once.
 * - Disabling happens once, while enabled: one event, one notice.
 * - A delivery that failed for good while the endpoint stays enabled
 *   tells the workspace, once per UTC day.
 *
 * An endpoint deleted or already disabled records nothing but what its
 * failures were.
 */
export class Reporting extends Domain.Decision(ReportAttempt, {
  reads: { endpoint: Endpoint, roster: Roster },
  keyOf: (cmd) => ({ endpoint: cmd.endpointId, roster: cmd.workspaceId }),
  decide: ({ endpoint, roster }, cmd) => {
    const s = endpoint.state;
    if (s._tag !== "Registered" || s.workspaceId !== cmd.workspaceId) return [];
    const enabled = s.listing.status._tag === "Enabled";
    const recorded = [];

    const disable = (reason: "failing" | "gone") => {
      const listing: Listing = {
        ...s.listing,
        status: { _tag: "Disabled", reason, at: cmd.at },
        updatedAt: cmd.at,
      };
      return [
        endpoint.record(EndpointDisabled.make({ workspaceId: s.workspaceId, reason, at: cmd.at })),
        roster.record(EndpointListed.make({ endpointId: cmd.endpointId, listing })),
      ];
    };

    let disabled = false;
    if (cmd.verdict === "succeeded") {
      if (s.failingSince !== null) recorded.push(endpoint.record(EndpointRecovered.make()));
    } else if (cmd.verdict === "gone") {
      if (enabled) {
        recorded.push(...disable("gone"));
        disabled = true;
      }
    } else if (cmd.verdict === "failed" && enabled) {
      if (s.failingSince === null) {
        recorded.push(endpoint.record(EndpointFailing.make({ since: cmd.at })));
      } else if (
        Duration.isGreaterThanOrEqualTo(
          DateTime.distance(s.failingSince, cmd.at),
          disableAfterFailingFor,
        )
      ) {
        recorded.push(...disable("failing"));
        disabled = true;
      }
    }

    const day = dayOf(cmd.at);
    if (cmd.final && cmd.verdict !== "succeeded" && enabled && !disabled && s.noticeDay !== day) {
      recorded.push(
        endpoint.record(
          DeliveriesFailing.make({ workspaceId: s.workspaceId, day, deliveryId: cmd.deliveryId }),
        ),
      );
    }
    return recorded;
  },
}) {}
