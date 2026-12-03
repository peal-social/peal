import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { RequestChannel, RequestKind, StaffReasonForRequest } from "./Request.ts";
import { Sender } from "./Sender.ts";

/** The one key every open request is listed under. */
export const AllOpen = Schema.Literal("open");
export type AllOpen = typeof AllOpen.Type;

/** Where an open request waits: for its sender's link, for staff, or for the payment provider. Persisted names. */
export const Waiting = Schema.Literals(["matching", "link", "staff", "provider"]);
export type Waiting = typeof Waiting.Type;

/** An open request, as staff read it. */
export const OpenRequest = Schema.Struct({
  kind: RequestKind,
  channel: RequestChannel,
  receivedAt: Schema.DateTimeUtc,
  desiredAt: Schema.NullOr(Schema.DateTimeUtc),
  waiting: Waiting,
  why: Schema.NullOr(StaffReasonForRequest),
  /** Until when the emailed link applies it, while it waits for it. */
  until: Schema.NullOr(Schema.DateTimeUtc),
  customerId: Schema.NullOr(WorkspaceId),
  sender: Schema.NullOr(Sender),
});
export type OpenRequest = typeof OpenRequest.Type;

const State = Schema.Struct({ requests: Schema.Record(Schema.String, OpenRequest) });
type State = typeof State.Type;

const changed = (v: State, id: string, change: Partial<OpenRequest>): State => {
  const line = v.requests[id];
  return line === undefined ? v : { requests: { ...v.requests, [id]: { ...line, ...change } } };
};

const settled = (v: State, id: string): State => ({
  requests: Object.fromEntries(Object.entries(v.requests).filter(([key]) => key !== id)),
});

/**
 * Every request to cancel or withdraw not settled yet, by its id: the
 * staff's desk. It shows those the form could not apply by itself (no
 * contract found, the link not followed) and any the payment provider has
 * not carried out, so none waits unseen. A request leaves it once applied,
 * refused or closed. Staff only.
 */
export class OpenRequests extends Domain.View(
  "OpenRequests",
  {
    from: [ContractRequest],
    key: AllOpen,
    keyOf: {
      RequestReceived: () => "open" as const,
      ConfirmationAwaited: () => "open" as const,
      RequestLeftToStaff: () => "open" as const,
      RequestTied: () => "open" as const,
      RequestDecided: () => "open" as const,
      RequestApplied: () => "open" as const,
      RequestRefused: () => "open" as const,
      RequestClosed: () => "open" as const,
    },
    middleware: [Session],
    rejects: [StaffOnly],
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
            waiting: e.channel === "form" ? ("matching" as const) : ("provider" as const),
            why: null,
            until: null,
            customerId: e.customerId,
            sender: e.sender,
          },
        },
      }),
      ConfirmationAwaited: (v, e, { source }) =>
        changed(v, source.id, { waiting: "link", until: e.until }),
      RequestLeftToStaff: (v, e, { source }) =>
        changed(v, source.id, { waiting: "staff", why: e.why, until: null }),
      RequestTied: (v, e, { source }) =>
        changed(v, source.id, {
          waiting: "provider",
          why: null,
          until: null,
          customerId: e.customerId,
        }),
      RequestDecided: (v, _, { source }) => changed(v, source.id, { waiting: "provider" }),
      RequestApplied: (v, _, { source }) => settled(v, source.id),
      RequestRefused: (v, _, { source }) => settled(v, source.id),
      RequestClosed: (v, _, { source }) => settled(v, source.id),
    },
  },
  {
    description:
      "Every request to cancel or withdraw not settled yet, by id: kind, how and when it came, the day asked, what it waits for (`matching`, `link`, `staff`, `provider`) and why it waits for staff, until when its link works, its contract once known, and what a form's sender wrote. Read with the key `open`. Staff only.",
  },
) {}

/** The server's staff only. */
export const OpenRequestsLive = OpenRequests.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      yield* staffOnly();
    }),
  ),
);
