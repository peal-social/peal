import * as Domain from "@alchemy.run/domain";
import { WebhookEndpointId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { LocalTime } from "@peal/shared/WallClock";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { requireHumanOwner, requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { WorkspaceListFull } from "../shared/WorkspaceListLimits.ts";

// --- Weekly Queue Slots ---

export const QueueSlot = Schema.Struct({
  dayOfWeek: Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 0 })),
  time: LocalTime,
});
export type QueueSlot = typeof QueueSlot.Type;

export class QueueSlotsConfigured extends Domain.Event("QueueSlotsConfigured", {
  slots: Schema.Array(QueueSlot),
  timeZone: TimeZone,
  workspaceId: WorkspaceId,
}) {}

export class ConfigureQueueSlots extends Domain.Command("ConfigureQueueSlots", {
  events: [QueueSlotsConfigured],
  input: {
    slots: Schema.Array(QueueSlot),
    timeZone: TimeZone,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
}) {}

const minuteOfWeek = (slot: QueueSlot): number =>
  (slot.dayOfWeek * 24 + slot.time.hour) * 60 + slot.time.minute;

/** Applies a slot delta: removals first, then additions, deduplicated and in weekly order. */
export const applyQueueSlotChange = (
  current: readonly QueueSlot[],
  add: readonly QueueSlot[],
  remove: readonly QueueSlot[],
): readonly QueueSlot[] => {
  const byMinute = new Map(current.map((slot) => [minuteOfWeek(slot), slot]));
  for (const slot of remove) {
    byMinute.delete(minuteOfWeek(slot));
  }
  for (const slot of add) {
    byMinute.set(minuteOfWeek(slot), slot);
  }

  return [...byMinute.values()].toSorted(
    (first, second) => minuteOfWeek(first) - minuteOfWeek(second),
  );
};

export class ChangeQueueSlots extends Domain.Command("ChangeQueueSlots", {
  events: [QueueSlotsConfigured],
  input: {
    add: Schema.Array(QueueSlot),
    remove: Schema.Array(QueueSlot),
    timeZone: TimeZone,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
}) {}

export const QueueState = Schema.Struct({
  slots: Schema.Array(QueueSlot),
  timeZone: Schema.NullOr(TimeZone),
});

type QueueSlots = typeof QueueState.Type;

export const hasSameSlots = (queue: QueueSlots, next: QueueSlots): boolean =>
  queue.timeZone === next.timeZone && Equal.equals(queue.slots, next.slots);

export class Queue extends Domain.Aggregate("Queue", {
  commands: [ConfigureQueueSlots, ChangeQueueSlots],
  decide: {
    ChangeQueueSlots: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "workspace:write", "workspace:write");

      const slots = applyQueueSlotChange(state.slots, command.add, command.remove);

      return hasSameSlots(state, { slots, timeZone: command.timeZone })
        ? []
        : [
            new QueueSlotsConfigured({
              slots,
              timeZone: command.timeZone,
              workspaceId: command.workspaceId,
            }),
          ];
    }),
    ConfigureQueueSlots: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "workspace:write", "workspace:write");

      return hasSameSlots(state, command)
        ? []
        : [
            new QueueSlotsConfigured({
              slots: command.slots,
              timeZone: command.timeZone,
              workspaceId: command.workspaceId,
            }),
          ];
    }),
  },
  evolve: {
    QueueSlotsConfigured: (_, event) => ({
      slots: event.slots,
      timeZone: event.timeZone,
    }),
  },
  id: WorkspaceId,
  initial: { slots: [], timeZone: null },
  keyOf: (command) => command.workspaceId,
  state: QueueState,
}) {}

// --- Standard Webhooks Endpoint ---

export const WebhookSecret = Schema.Redacted(Schema.NonEmptyString.check(Schema.isMaxLength(256)));
export const WebhookUrl = Schema.String.check(Schema.isPattern(/^https:\/\/.+/u));

/** Longest webhook URL, in UTF-16 code units. Endpoints saved before this limit still load. */
export const maxWebhookUrlLength = 2048;

export class WebhookAlreadyExists extends Domain.Rejection("WebhookAlreadyExists") {}
export class WebhookNotFound extends Domain.Rejection("WebhookNotFound") {}
export class EmptyWebhookEvents extends Domain.Rejection("EmptyWebhookEvents") {}

export class WebhookEndpointRegistered extends Domain.Event("WebhookEndpointRegistered", {
  endpointId: WebhookEndpointId,
  events: Schema.Array(SubscribableEventType),
  secret: WebhookSecret,
  url: WebhookUrl,
  workspaceId: WorkspaceId,
}) {}

export class WebhookEndpointRevoked extends Domain.Event("WebhookEndpointRevoked", {
  endpointId: WebhookEndpointId,
  workspaceId: WorkspaceId,
}) {}

export class RegisterWebhookEndpoint extends Domain.Command("RegisterWebhookEndpoint", {
  events: [WebhookEndpointRegistered],
  input: {
    endpointId: WebhookEndpointId,
    events: Schema.Array(SubscribableEventType),
    secret: WebhookSecret,
    url: WebhookUrl.check(Schema.isMaxLength(maxWebhookUrlLength)),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    WebhookAlreadyExists,
    EmptyWebhookEvents,
    WorkspaceListFull,
  ],
  reply: { endpointId: WebhookEndpointId },
}) {}

export class RevokeWebhookEndpoint extends Domain.Command("RevokeWebhookEndpoint", {
  events: [WebhookEndpointRevoked],
  input: {
    endpointId: WebhookEndpointId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, WebhookNotFound],
}) {}

export const WebhookEndpointState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Active", {
    endpointId: WebhookEndpointId,
    events: Schema.Array(SubscribableEventType),
    secret: WebhookSecret,
    url: WebhookUrl,
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Revoked", {
    workspaceId: WorkspaceId,
  }),
]);

export class WebhookEndpoint extends Domain.Aggregate("WebhookEndpoint", {
  commands: [RegisterWebhookEndpoint, RevokeWebhookEndpoint],
  decide: {
    RegisterWebhookEndpoint: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "register a webhook endpoint");

      if (state._tag !== "Absent") {
        return yield* new WebhookAlreadyExists();
      }

      if (command.events.length === 0) {
        return yield* new EmptyWebhookEvents();
      }

      return [
        new WebhookEndpointRegistered({
          endpointId: command.endpointId,
          events: [...new Set(command.events)],
          secret: command.secret,
          url: command.url,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RevokeWebhookEndpoint: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "revoke a webhook endpoint");

      if (state._tag === "Absent" || state.workspaceId !== command.workspaceId) {
        return yield* new WebhookNotFound();
      }

      if (state._tag === "Revoked") {
        return [];
      }

      return [
        new WebhookEndpointRevoked({
          endpointId: command.endpointId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
  },
  evolve: {
    WebhookEndpointRegistered: (_, event) => ({
      _tag: "Active" as const,
      endpointId: event.endpointId,
      events: event.events,
      secret: event.secret,
      url: event.url,
      workspaceId: event.workspaceId,
    }),
    WebhookEndpointRevoked: (_, event) => ({
      _tag: "Revoked" as const,
      workspaceId: event.workspaceId,
    }),
  },
  id: WebhookEndpointId,
  initial: { _tag: "Absent" },
  keyOf: (command) => command.endpointId,
  reply: {
    RegisterWebhookEndpoint: (state) => ({
      endpointId: state._tag === "Active" ? state.endpointId : WebhookEndpointId.make("absent"),
    }),
  },
  state: WebhookEndpointState,
  transitions: {
    RevokedWebhookStaysRevoked: ({ after, before }) =>
      before._tag !== "Revoked" || after._tag === "Revoked",
  },
}) {}

/** Prefix stored in domain events instead of plaintext webhook signing secrets. */
export const REDACTED_WEBHOOK_SECRET_PREFIX = "redacted:";

/** Placeholder written by `ScrubWebhookEndpointSecret` when scrubbing legacy plaintext secrets. */
export const LEGACY_REDACTED_WEBHOOK_SECRET = `${REDACTED_WEBHOOK_SECRET_PREFIX}legacy`;

const redactedWebhookSecretPattern = /^redacted:(?:legacy|[0-9a-f]{64})$/u;

/** Whether a domain-stored webhook secret is already an opaque redacted placeholder. */
export const isRedactedWebhookSecret = (value: string): boolean =>
  redactedWebhookSecretPattern.test(value);

/**
 * Replaces any legacy plaintext webhook signing secret stored in `WebhookEndpointRegistered`
 * events (and derived `WorkspaceWebhooks` input logs) with an opaque redacted placeholder.
 * Active signing secrets are stored encrypted with AES-256-GCM in `peal_webhook_endpoints`.
 */
export class ScrubWebhookEndpointSecret extends Domain.Rewrite("ScrubWebhookEndpointSecret", {
  events: {
    WebhookEndpointRegistered: (event) =>
      isRedactedWebhookSecret(Redacted.value(event.secret))
        ? event
        : new WebhookEndpointRegistered({
            endpointId: event.endpointId,
            events: event.events,
            secret: Redacted.make(LEGACY_REDACTED_WEBHOOK_SECRET),
            url: event.url,
            workspaceId: event.workspaceId,
          }),
  },
  of: WebhookEndpoint,
}) {}
