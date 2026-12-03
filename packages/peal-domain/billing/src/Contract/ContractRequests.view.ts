import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { readBilling } from "../Grants.ts";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { Money, Refusal, RequestChannel, RequestKind } from "./Request.ts";

/** Where a request about the customer's contract stands, as its members read it. Persisted names. */
export const RequestStatus = Schema.Literals([
  "received",
  "decided",
  "applied",
  "refused",
  "leftToStaff",
  "closed",
]);
export type RequestStatus = typeof RequestStatus.Type;

/** A request about the customer's contract: what was asked, when, and what became of it. */
export const RequestLine = Schema.Struct({
  kind: RequestKind,
  channel: RequestChannel,
  receivedAt: Schema.DateTimeUtc,
  desiredAt: Schema.NullOr(Schema.DateTimeUtc),
  status: RequestStatus,
  /** When the contract ends, or ended, once decided. */
  endsAt: Schema.NullOr(Schema.DateTimeUtc),
  refunded: Schema.NullOr(Money),
  refusal: Schema.NullOr(Refusal),
});
export type RequestLine = typeof RequestLine.Type;

const State = Schema.Struct({ requests: Schema.Record(Schema.String, RequestLine) });
type State = typeof State.Type;

const changed = (v: State, id: string, change: Partial<RequestLine>): State => {
  const line = v.requests[id];
  return line === undefined ? v : { requests: { ...v.requests, [id]: { ...line, ...change } } };
};

/**
 * The requests to cancel the customer's contract or withdraw from it, by
 * their id: a member's from the moment it came, a form's once tied to it,
 * each with what became of it. The paying workspace's members with
 * billing:read read it, so the billing page shows a request applied, or
 * refused and why.
 */
export class ContractRequests extends Domain.View(
  "ContractRequests",
  {
    from: [ContractRequest],
    key: Customer,
    keyOf: {
      RequestReceived: ({ event }) =>
        event.customerId === null ? undefined : Customer.ref(event.customerId),
      RequestTied: ({ event }) => Customer.ref(event.customerId),
      RequestDecided: ({ event }) => Customer.ref(event.customerId),
      RequestRefused: ({ event }) => Customer.ref(event.customerId),
      RequestApplied: ({ event }) => Customer.ref(event.customerId),
      RequestLeftToStaff: ({ event }) =>
        event.customerId === null ? undefined : Customer.ref(event.customerId),
      RequestClosed: ({ event }) =>
        event.customerId === null ? undefined : Customer.ref(event.customerId),
    },
    middleware: [Session],
    rejects: [MissingPermission],
    state: State,
    initial: { requests: {} },
    evolve: {
      RequestReceived: (v, e, { source }) => ({
        requests: {
          ...v.requests,
          [source.id]: {
            kind: e.kind,
            channel: e.channel,
            receivedAt: e.receivedAt,
            desiredAt: e.desiredAt,
            status: "received" as const,
            endsAt: null,
            refunded: null,
            refusal: null,
          },
        },
      }),
      RequestTied: (v, e, { source }) => ({
        requests: {
          ...v.requests,
          [source.id]: {
            kind: e.kind,
            channel: "form" as const,
            receivedAt: e.receivedAt,
            desiredAt: v.requests[source.id]?.desiredAt ?? null,
            status: "received" as const,
            endsAt: null,
            refunded: null,
            refusal: null,
          },
        },
      }),
      RequestDecided: (v, e, { source }) =>
        changed(v, source.id, { status: "decided", endsAt: e.endsAt }),
      RequestRefused: (v, e, { source }) =>
        changed(v, source.id, { status: "refused", refusal: e.refusal }),
      RequestApplied: (v, e, { source }) =>
        changed(v, source.id, { status: "applied", endsAt: e.effectiveAt, refunded: e.refunded }),
      RequestLeftToStaff: (v, _, { source }) => changed(v, source.id, { status: "leftToStaff" }),
      RequestClosed: (v, _, { source }) => changed(v, source.id, { status: "closed" }),
    },
  },
  {
    description:
      "The requests to cancel the paying workspace's contract or withdraw from it, by id: kind, how and when each came, the day asked, and what became of it (`received`, `decided`, `applied` with when it ends and what went back, `refused` with why, `leftToStaff`, `closed`). Needs billing:read.",
  },
) {}

/** A member of the paying workspace with billing:read. */
export const ContractRequestsLive = ContractRequests.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readBilling, request.key.id);
    }),
  ),
);
