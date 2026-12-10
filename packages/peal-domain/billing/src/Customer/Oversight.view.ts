import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Plan } from "../Plan.ts";
import { Customer } from "./Customer.aggregate.ts";
import { CustomerState, initialCustomer } from "./CustomerState.ts";
import { Standing, entitlementOf } from "./Entitlements.ts";

/** The last time staff took the free tier away or gave it back: who, why and when. */
export const FreeTierChange = Schema.Struct({
  freeTier: Schema.Boolean,
  by: Schema.String,
  reason: StaffReason,
  at: Schema.DateTimeUtc,
});
export type FreeTierChange = typeof FreeTierChange.Type;

/** The last time staff granted or revoked a limit override: who, why and when. */
export const LimitOverrideChange = Schema.Struct({
  limitOverride: Schema.Boolean,
  by: Schema.String,
  reason: StaffReason,
  at: Schema.DateTimeUtc,
});
export type LimitOverrideChange = typeof LimitOverrideChange.Type;

export const OversightState = Schema.Struct({
  opened: Schema.Boolean,
  /** The workspaces it pays for, the paying one first. */
  workspaces: Schema.Array(WorkspaceId),
  plan: Plan,
  standing: Standing,
  freeTier: Schema.Boolean,
  limitOverride: Schema.Boolean,
  paid: Schema.Boolean,
  /** Whether the payment provider knows it: a checkout was started once. */
  atProvider: Schema.Boolean,
  /** How many connected social accounts it pays a place for. */
  places: Schema.Int,
  subscriptions: CustomerState.fields.subscriptions,
  lastFreeTierChange: Schema.NullOr(FreeTierChange),
  lastLimitOverrideChange: Schema.NullOr(LimitOverrideChange),
});
export type OversightState = typeof OversightState.Type;

const entitled = (
  v: OversightState,
  subscriptions: OversightState["subscriptions"],
): OversightState => {
  const { plan, standing } = entitlementOf({ ...initialCustomer, subscriptions });
  return { ...v, subscriptions, plan, standing };
};

/**
 * A customer as the server's staff see it when they handle abuse of the
 * free tier or a question about a bill: the workspaces it pays for, its
 * plan and standing, whether it keeps the free tier and the last time
 * staff changed that, with their reason, whether an invoice was paid,
 * whether the payment provider knows it, and how many places it pays.
 */
export class Oversight extends Domain.View(
  "Oversight",
  {
    from: [Customer],
    key: Customer,
    middleware: [Session],
    rejects: [StaffOnly],
    // 1: staff limit override and its last change.
    version: 1,
    state: OversightState,
    initial: {
      opened: false,
      workspaces: [],
      plan: "free",
      standing: "free",
      freeTier: true,
      limitOverride: false,
      paid: false,
      atProvider: false,
      places: 0,
      subscriptions: {},
      lastFreeTierChange: null,
      lastLimitOverrideChange: null,
    },
    evolve: {
      CustomerOpened: (v) => ({ ...v, opened: true }),
      WorkspaceAdded: (v, e) =>
        v.workspaces.includes(e.workspaceId)
          ? v
          : { ...v, workspaces: [...v.workspaces, e.workspaceId] },
      SubscriptionChanged: (v, e) =>
        entitled(v, {
          ...v.subscriptions,
          [e.subscriptionId]: {
            plan: e.plan,
            status: e.status,
            at: e.at,
            providerCustomerId: e.providerCustomerId,
            startedAt: e.startedAt,
          },
        }),
      FirstInvoicePaid: (v) => ({ ...v, paid: true }),
      ProviderCustomerRecorded: (v) => ({ ...v, atProvider: true }),
      PlaceReserved: (v) => ({ ...v, places: v.places + 1 }),
      PlaceReleased: (v) => ({ ...v, places: Math.max(0, v.places - 1) }),
      PaymentMethodRequired: (v, e, { at }) => ({
        ...v,
        freeTier: false,
        lastFreeTierChange: { freeTier: false, by: e.by, reason: e.reason, at },
      }),
      FreeTierRestored: (v, e, { at }) => ({
        ...v,
        freeTier: true,
        lastFreeTierChange: { freeTier: true, by: e.by, reason: e.reason, at },
      }),
      LimitOverrideGranted: (v, e, { at }) => ({
        ...v,
        limitOverride: true,
        lastLimitOverrideChange: { limitOverride: true, by: e.by, reason: e.reason, at },
      }),
      LimitOverrideRevoked: (v, e, { at }) => ({
        ...v,
        limitOverride: false,
        lastLimitOverrideChange: { limitOverride: false, by: e.by, reason: e.reason, at },
      }),
    },
  },
  {
    description:
      "A customer as the server's staff see it: the workspaces it pays for, its plan and standing, whether it keeps its free tier and the last time staff changed that (who, why, when), whether an invoice was paid, whether the payment provider knows it, and how many connected social accounts it pays a place for. Staff only.",
  },
) {}

/** The server's staff only. */
export const OversightLive = Oversight.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      yield* staffOnly();
    }),
  ),
);
