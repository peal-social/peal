import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Meter, SpendGroup } from "./Meter.ts";
import type { PaidPlan } from "./Plan.ts";

/** What every fact names: the event it comes from, the workspace told, and when. */
interface Told {
  /** The told event's `<stream>:<seq>`: told twice, each model acts once. */
  readonly eventId: string;
  /** One of the workspaces the customer pays for: a fact of a customer's month is told in each. */
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
}

/**
 * A fact of a customer's month, as each workspace it pays for hears it:
 *
 * - `AllowanceReached`: the month's included units of `meter` are used,
 *   until `resetsAt`.
 * - `SpendCapUsed`: `percent` (80, then 100) of a spend cap is spent; the
 *   cap is in it, so a raised cap is told again.
 */
export type Fact =
  | (Told & {
      readonly _tag: "AllowanceReached";
      readonly meter: Meter;
      readonly allowed: number;
      readonly resetsAt: DateTime.Utc;
    })
  | (Told & {
      readonly _tag: "SpendCapUsed";
      readonly group: SpendGroup;
      readonly percent: 80 | 100;
      readonly cap: number;
      readonly resetsAt: DateTime.Utc;
    })
  // The customer's contract was cancelled and ends at `endsAt`; or a consumer withdrew from it, and `refunded` goes back.
  | (Told & {
      readonly _tag: "SubscriptionCancelled";
      readonly plan: PaidPlan;
      readonly endsAt: DateTime.Utc;
    })
  | (Told & {
      readonly _tag: "SubscriptionWithdrawn";
      readonly plan: PaidPlan;
      readonly refunded: { readonly amount: number; readonly currency: string };
      readonly withdrawnAt: DateTime.Utc;
    });

/**
 * The models that hear of a customer's month: the notices of the members
 * who manage billing in each workspace it pays for. The server sends
 * `IssueNotice` under an id made from `eventId` and the workspace, so a
 * second telling tells once. A port.
 */
export class Announcements extends Context.Service<
  Announcements,
  { readonly announce: (fact: Fact) => Effect.Effect<void> }
>()("Peal/Billing/Announcements") {}
