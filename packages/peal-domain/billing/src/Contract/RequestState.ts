import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PaidPlan } from "../Plan.ts";
import {
  Credit,
  Ending,
  Money,
  Refusal,
  RequestChannel,
  RequestKind,
  StaffReasonForRequest,
} from "./Request.ts";
import { Sender } from "./Sender.ts";

/**
 * Where a request stands:
 *
 * - `none`: nothing received under its id;
 * - `received`: recorded; a member's names its contract and is decided
 *   next, a form's is matched next;
 * - `awaitingConfirmation`: its address manages a contract, and the link
 *   emailed there applies it;
 * - `leftToStaff`: it waits for staff (`why` says why);
 * - `tied`: a form's request tied to its contract, to decide;
 * - `decided`: what it does is kept, and the payment provider is asked;
 * - `applied`, `refused`, `closed`: settled.
 *
 * Persisted names.
 */
export const RequestPhase = Schema.Literals([
  "none",
  "received",
  "awaitingConfirmation",
  "leftToStaff",
  "tied",
  "decided",
  "applied",
  "refused",
  "closed",
]);
export type RequestPhase = typeof RequestPhase.Type;

/** What was decided for a request, kept so it is carried out as decided, however often. */
export const Decision = Schema.Struct({
  subscriptionId: Schema.NonEmptyString,
  plan: PaidPlan,
  ending: Schema.NullOr(Ending),
  endsAt: Schema.DateTimeUtc,
  credits: Schema.Array(Credit),
  currency: Schema.NonEmptyString,
  invoiceNow: Schema.Boolean,
});
export type Decision = typeof Decision.Type;

/** A request to cancel a contract or to withdraw from it, and what became of it. */
export const RequestState = Schema.Struct({
  phase: RequestPhase,
  kind: Schema.NullOr(RequestKind),
  channel: Schema.NullOr(RequestChannel),
  /** The paying workspace whose contract it is about, once known. */
  customerId: Schema.NullOr(WorkspaceId),
  receivedAt: Schema.NullOr(Schema.DateTimeUtc),
  desiredAt: Schema.NullOr(Schema.DateTimeUtc),
  /** A form's sender, as they wrote it. */
  sender: Schema.NullOr(Sender),
  /** Until when the emailed link applies it, while it waits for it. */
  until: Schema.NullOr(Schema.DateTimeUtc),
  why: Schema.NullOr(StaffReasonForRequest),
  decision: Schema.NullOr(Decision),
  refusal: Schema.NullOr(Refusal),
  /** When the contract ends, or ended, once applied. */
  effectiveAt: Schema.NullOr(Schema.DateTimeUtc),
  refunded: Schema.NullOr(Money),
  /** Whether what a form's sender wrote was forgotten, its key shredded. */
  forgotten: Schema.Boolean,
  /** When the contract a form's request was tied to went, which starts the end of its sender's retention. */
  releasedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type RequestState = typeof RequestState.Type;

export const initialRequest: RequestState = {
  phase: "none",
  kind: null,
  channel: null,
  customerId: null,
  receivedAt: null,
  desiredAt: null,
  sender: null,
  until: null,
  why: null,
  decision: null,
  refusal: null,
  effectiveAt: null,
  refunded: null,
  forgotten: false,
  releasedAt: null,
};

/** Whether staff may still apply or close it: it waits, and nothing is being carried out. */
export const waitsForStaff = (s: RequestState): boolean =>
  s.phase === "awaitingConfirmation" ||
  s.phase === "leftToStaff" ||
  (s.phase === "received" && s.channel === "form");

/** Whether it waits for its decision: a member's, received; or a form's, tied to its contract. */
export const decidable = (s: RequestState): boolean =>
  s.customerId !== null && (s.phase === "received" || s.phase === "tied");
