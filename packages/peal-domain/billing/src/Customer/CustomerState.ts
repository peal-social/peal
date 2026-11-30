import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Cents } from "../Meter.ts";
import { CalendarMonth } from "../Period/Period.id.ts";
import { Subscription } from "./Subscription.ts";

/**
 * A customer: the workspace that pays (its id is that workspace's) and the
 * workspaces it pays for, whose limits it pools; its subscriptions as the
 * payment provider last described each; whether it keeps the free tier;
 * its spend caps; and, until a first invoice is paid, what closed periods
 * billed and nobody paid yet.
 */
export const CustomerState = Schema.Struct({
  opened: Schema.Boolean,
  workspaces: Schema.Array(WorkspaceId),
  /** False once staff required a payment method: nothing is included without one. */
  freeTier: Schema.Boolean,
  /** By the subscription's id at the payment provider. */
  subscriptions: Schema.Record(Schema.String, Subscription),
  /** The subscriptions found beside another per-social-account one, already told to end. */
  duplicates: Schema.Array(Schema.String),
  /** The spend caps it set, in cents; null keeps the rate card's. */
  spendCaps: Schema.Struct({ assistant: Schema.NullOr(Cents), x: Schema.NullOr(Cents) }),
  /** Whether an invoice of it was paid that took something: the threshold lifts for good. */
  paid: Schema.Boolean,
  /** What closed periods billed past what was included, while nothing was paid. */
  unpaid: Cents,
  /** The last period whose charge was carried. */
  carriedThrough: Schema.NullOr(CalendarMonth),
  /** The places its connected social accounts hold, by reservation (`social-account:<id>`), across the workspaces it pays for. */
  places: Schema.Array(Schema.String),
});
export type CustomerState = typeof CustomerState.Type;

export const initialCustomer: CustomerState = {
  opened: false,
  workspaces: [],
  freeTier: true,
  subscriptions: {},
  duplicates: [],
  spendCaps: { assistant: null, x: null },
  paid: false,
  unpaid: 0,
  carriedThrough: null,
  places: [],
};
