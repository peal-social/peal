import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { EventType } from "../Event/Catalogue.ts";
import { EventId } from "../Event/Event.id.ts";
import { retention } from "../Limits.ts";
import { Attempt, Status, statusAfter } from "./Attempt.ts";
import { CreateDelivery, DeliveryCreated } from "./CreateDelivery.command.ts";
import { DeliveryId } from "./Delivery.id.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";
import { DeliveryExpired, ExpireDelivery } from "./ExpireDelivery.command.ts";
import { AttemptRecorded, DeliveryAbandoned, RecordAttempt } from "./RecordAttempt.command.ts";

export const Open = Schema.TaggedStruct("Open", {
  workspaceId: WorkspaceId,
  endpointId: EndpointId,
  eventId: EventId,
  type: EventType,
  resourceId: Schema.String,
  createdAt: Schema.DateTimeUtc,
  lastRunAt: Schema.optionalKey(Schema.DateTimeUtc),
  run: Schema.Int,
  attempts: Schema.Array(Attempt),
  status: Status,
  expired: Schema.Boolean,
});
export type Open = typeof Open.Type;

export const DeliveryState = Schema.Union([Schema.TaggedStruct("Absent", {}), Open]);
export type DeliveryState = typeof DeliveryState.Type;

const whileOpen = (s: DeliveryState, f: (open: Open) => Open): DeliveryState =>
  s._tag === "Open" ? f(s) : s;

const waiting: Status = { _tag: "Pending", nextAttemptAt: null, retryInMillis: 0 };

/**
 * One event on its way to one endpoint, keyed by both: its attempts, run
 * by run, and where it stands. A resend is a new run of the same delivery
 * (`Resending`, `BulkResending`), so a delivery still on its way is never
 * resent twice at once.
 */
export class Delivery extends Domain.Aggregate(
  "Delivery",
  {
    id: DeliveryId,
    state: DeliveryState,
    initial: { _tag: "Absent" },
    events: [DeliveryResent],
    commands: [CreateDelivery, RecordAttempt, ExpireDelivery],
    keyOf: (command) => command.deliveryId,
    decide: {
      CreateDelivery: (s, cmd) =>
        s._tag !== "Absent"
          ? []
          : [
              DeliveryCreated.make({
                workspaceId: cmd.workspaceId,
                endpointId: cmd.endpointId,
                eventId: cmd.eventId,
                type: cmd.type,
                resourceId: cmd.resourceId,
              }),
            ],
      RecordAttempt: (s, cmd, { now }) => {
        if (s._tag !== "Open" || s.run !== cmd.run || s.status._tag !== "Pending") return [];
        if (s.attempts.some((attempt) => attempt.run === cmd.run && attempt.number === cmd.number))
          return [];
        const made = cmd.made;
        if (made._tag === "NotSent")
          return [DeliveryAbandoned.make({ run: cmd.run, reason: made.reason, at: now })];
        return [
          AttemptRecorded.make({
            attempt: {
              run: cmd.run,
              number: cmd.number,
              at: made.at,
              durationMs: made.durationMs,
              outcome: made.outcome,
            },
            status: statusAfter(cmd.number, made.at, made.outcome),
          }),
        ];
      },
      ExpireDelivery: (s, _, { now }) => {
        if (s._tag !== "Open" || s.expired || s.status._tag === "Pending") return [];
        const retainUntil = DateTime.addDuration(s.lastRunAt ?? s.createdAt, retention);
        return DateTime.isLessThan(now, retainUntil) ? [] : [DeliveryExpired.make()];
      },
    },
    evolve: {
      DeliveryCreated: (_, e, { at }) => ({
        _tag: "Open" as const,
        workspaceId: e.workspaceId,
        endpointId: e.endpointId,
        eventId: e.eventId,
        type: e.type,
        resourceId: e.resourceId,
        createdAt: at,
        lastRunAt: at,
        run: 1,
        attempts: [],
        status: waiting,
        expired: false,
      }),
      AttemptRecorded: (s, e) =>
        whileOpen(s, (open) => ({
          ...open,
          attempts: [...open.attempts, e.attempt],
          status: e.status,
        })),
      DeliveryAbandoned: (s, e) =>
        whileOpen(s, (open) => ({
          ...open,
          status: { _tag: "Failed" as const, at: e.at, reason: e.reason },
        })),
      DeliveryResent: (s, e, { at }) =>
        whileOpen(s, (open) => ({ ...open, run: e.run, lastRunAt: at, status: waiting })),
      DeliveryExpired: (s) => whileOpen(s, (open) => ({ ...open, expired: true })),
    },
    reply: {
      RecordAttempt: (s) =>
        s._tag === "Open" && s.status._tag === "Pending"
          ? { next: { _tag: "Retry" as const, delayMillis: s.status.retryInMillis } }
          : { next: { _tag: "Stop" as const } },
    },
  },
  {
    description:
      "One event on its way to one endpoint: its attempts, run by run, and where it stands.",
  },
) {}
