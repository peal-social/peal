import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { EventType } from "../Event/Catalogue.ts";
import { EventId } from "../Event/Event.id.ts";
import { Attempt, FailureReason, type Status } from "./Attempt.ts";
import { DeliveryId } from "./Delivery.id.ts";
import type { AbandonReason } from "./RecordAttempt.command.ts";

/** Where a delivery stands, as the log shows it. */
export const LogStatus = Schema.Literals(["pending", "succeeded", "failed"]);
export type LogStatus = typeof LogStatus.Type;

/**
 * One delivery, as the log keeps it and the `List` query answers it: what
 * it sent where, its attempts (status, response code, an excerpt of a
 * refusal, duration), and where it stands.
 */
export const Row = Schema.Struct({
  deliveryId: DeliveryId,
  workspaceId: WorkspaceId,
  endpointId: EndpointId,
  eventId: EventId,
  type: EventType,
  resourceId: Schema.String,
  createdAt: Schema.DateTimeUtc,
  run: Schema.Int,
  status: LogStatus,
  reason: Schema.NullOr(FailureReason),
  nextAttemptAt: Schema.NullOr(Schema.DateTimeUtc),
  attempts: Schema.Array(Attempt),
});
export type Row = typeof Row.Type;

/** What one event of a delivery changes in its row. */
export type Change =
  | { readonly _tag: "Attempted"; readonly attempt: Attempt; readonly status: Status }
  | {
      readonly _tag: "Abandoned";
      readonly at: DateTime.Utc;
      readonly reason: AbandonReason;
    }
  | { readonly _tag: "Resent"; readonly run: number };

/** Which of a workspace's deliveries the log answers. */
export interface Filter {
  readonly endpointId: Option.Option<EndpointId>;
  readonly type: Option.Option<EventType>;
  readonly status: Option.Option<LogStatus>;
  readonly resourceId: Option.Option<string>;
}

/** Where a page ends, newest first: the last delivery's creation, then its id. */
const PageEnd = Schema.Struct({ createdAt: Schema.Finite, id: Schema.String });
type PageEnd = typeof PageEnd.Type;
const PageCursor = pageCursor(PageEnd);

export const cursorOf = (row: Row): string =>
  PageCursor.encode({
    createdAt: DateTime.toEpochMillis(row.createdAt),
    id: row.deliveryId,
  });

/** Where the next page starts; none for a string that is no cursor of this log. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/** Each change applied in order: a change at or before `seq` was applied already. */
export const applyChange = (row: Row, change: Change): Row =>
  Match.valueTags(change, {
    Attempted: (attempted): Row => {
      const { status } = attempted;
      let nextStatus: Row["status"];
      if (status._tag === "Pending") {
        nextStatus = "pending";
      } else if (status._tag === "Succeeded") {
        nextStatus = "succeeded";
      } else {
        nextStatus = "failed";
      }
      return {
        ...row,
        attempts: [...row.attempts, attempted.attempt],
        status: nextStatus,
        reason: status._tag === "Failed" ? status.reason : null,
        nextAttemptAt: status._tag === "Pending" ? status.nextAttemptAt : null,
      };
    },
    Abandoned: (abandoned): Row => ({
      ...row,
      status: "failed",
      reason: abandoned.reason,
      nextAttemptAt: null,
    }),
    Resent: (resent): Row => ({
      ...row,
      run: resent.run,
      status: "pending",
      reason: null,
      nextAttemptAt: null,
    }),
  });

/**
 * The delivery log outside the model: the `DeliveryLog` projection writes
 * it and the `List` query reads it. Production backs it with Postgres;
 * stories with memory. Every write is keyed by the event it comes from,
 * so a replay changes nothing.
 */
export class DeliveryIndex extends Context.Service<
  DeliveryIndex,
  {
    /** Keeps a new delivery's row, leaving one the log has as it is. */
    readonly create: (row: Row, seq: number) => Effect.Effect<void>;
    /** Applies a change to a delivery's row, unless the change at `seq` or a later one was applied. */
    readonly apply: (deliveryId: DeliveryId, seq: number, change: Change) => Effect.Effect<void>;
    /** Deletes deliveries' rows. */
    readonly remove: (deliveryIds: ReadonlyArray<DeliveryId>) => Effect.Effect<void>;
    /** One page of a workspace's deliveries, newest first. */
    readonly page: (
      workspaceId: WorkspaceId,
      filter: Filter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<Row>>;
    /** Every delivery of a workspace, with its event: what erasing it removes. */
    readonly ofWorkspace: (
      workspaceId: WorkspaceId,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly deliveryId: DeliveryId; readonly eventId: EventId }>
    >;
  }
>()("Peal/Webhooks/DeliveryIndex") {}

const newestFirst = (a: Row, b: Row): number => {
  const delta = DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt);
  if (delta !== 0) return delta;
  if (a.deliveryId < b.deliveryId) return 1;
  if (a.deliveryId > b.deliveryId) return -1;
  return 0;
};

const after =
  (end: PageEnd) =>
  (row: Row): boolean => {
    const at = DateTime.toEpochMillis(row.createdAt);
    return at < end.createdAt || (at === end.createdAt && row.deliveryId < end.id);
  };

const matches = <A>(wanted: Option.Option<A>, value: A): boolean =>
  Option.match(wanted, { onNone: () => true, onSome: (one) => one === value });

/** A log in memory, for stories and tests. */
export const memoryDeliveryIndex = () => {
  const rows = new Map<string, { row: Row; seq: number }>();
  return Layer.succeed(DeliveryIndex, {
    create: (row, seq) =>
      Effect.sync(() => {
        if (!rows.has(row.deliveryId)) rows.set(row.deliveryId, { row, seq });
      }),
    apply: (deliveryId, seq, change) =>
      Effect.sync(() => {
        const kept = rows.get(deliveryId);
        if (kept !== undefined && seq > kept.seq)
          rows.set(deliveryId, { row: applyChange(kept.row, change), seq });
      }),
    remove: (deliveryIds) =>
      Effect.sync(() => {
        for (const deliveryId of deliveryIds) rows.delete(deliveryId);
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const found = rows
          .values()
          .map(({ row }) => row)
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              matches(filter.endpointId, row.endpointId) &&
              matches(filter.type, row.type) &&
              matches(filter.status, row.status) &&
              matches(filter.resourceId, row.resourceId),
          )
          .toArray()
          .sort(newestFirst)
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: after }));
        const entries = found.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries,
          cursor: found.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    ofWorkspace: (workspaceId) =>
      Effect.sync(() =>
        rows
          .values()
          .filter(({ row }) => row.workspaceId === workspaceId)
          .map(({ row }) => ({ deliveryId: row.deliveryId, eventId: row.eventId }))
          .toArray(),
      ),
  });
};

/** A fresh log in memory each time it is built. */
export const MemoryDeliveryIndex = Layer.suspend(memoryDeliveryIndex);
