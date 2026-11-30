import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Units } from "../Meter.ts";
import { Pricing } from "../Pricing.middleware.ts";

/** A connected account holds one of the customer's places, under its reservation. */
export class PlaceReserved extends Domain.Event("PlaceReserved", { reservation: Schema.NonEmptyString }) {}

/** The customer's plan holds no more accounts: `limit` across the workspaces it pays for. */
export class NoPlace extends Domain.Rejection(
  "NoPlace",
  { limit: Units },
  { httpApiStatus: 402, description: "The plan holds no more accounts across the workspaces it pays for." },
) {}

/** The account's platform bills each call, which only per-account pricing pays for. */
export class PaymentRequired extends Domain.Rejection(
  "PaymentRequired",
  {},
  { httpApiStatus: 402, description: "This account's platform bills each call: it needs per-account pricing." },
) {}

/**
 * Hold one of the customer's places for an account about to be added,
 * under a reservation named after it (`account:<id>`): asked again, it
 * holds the same one and records nothing. Refused past what the plan
 * holds (`NoPlace`), pooled across the workspaces the customer pays for,
 * and for an account on a platform that bills each call unless the
 * customer is on per-account pricing (`PaymentRequired`). On a server that
 * does not bill, nothing is held or refused.
 */
export class ReservePlace extends Domain.Command(
  "ReservePlace",
  {
    middleware: [Pricing],
    input: {
      customerId: WorkspaceId,
      reservation: Schema.NonEmptyString,
      /** Whether the account's platform bills each call (X). */
      billedPerUse: Schema.Boolean,
    },
    events: [PlaceReserved],
    rejects: [NoPlace, PaymentRequired],
  },
  {
    description:
      "Holds one of the customer's places for an account, under its reservation. Refused past what the plan holds across the workspaces it pays for. Nothing is held on a server that does not bill.",
  },
) {}
