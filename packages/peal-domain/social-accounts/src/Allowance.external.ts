import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "./Platform.ts";

/** The plan holds no more accounts: `limit` across the workspaces that share it. */
export class LimitReached extends Domain.Rejection(
  "LimitReached",
  { limit: Schema.Int },
  { httpApiStatus: 402, description: "The plan holds no more accounts." },
) {}

/**
 * The platform's calls are billed to the workspace per use (X), and its
 * billing does not pay for them: per-social-account pricing with a payment method.
 */
export class PaymentRequired extends Domain.Rejection(
  "PaymentRequired",
  {},
  {
    httpApiStatus: 402,
    description: "This platform's accounts need a plan that pays for their use.",
  },
) {}

/**
 * The places a plan has for accounts, as billing keeps them: the plan's
 * limit is pooled across the workspaces of one customer, so it is
 * asked of billing, never counted here. Each account holds one place under
 * a `reservation` named after it (`social-account:<id>`), so asking again for the
 * same account answers as the first time, and releasing twice releases
 * once. The server implements it with billing's internal Api; a server
 * that does not bill answers every reservation.
 */
export class Allowance extends Domain.ExternalSystem(
  "Allowance",
  {
    /** Hold a place for an account about to be added, or refuse. */
    reserve: {
      args: { reservation: Schema.String, workspaceId: WorkspaceId, platform: Platform },
      success: {},
      error: [LimitReached, PaymentRequired],
    },
    /**
     * Hand an account's place to the account it became in another workspace
     * of the same plan, asking no limit: the plan holds as many accounts as
     * before. Handing it again does nothing.
     */
    transfer: {
      args: { from: Schema.String, to: Schema.String, workspaceId: WorkspaceId },
      success: {},
    },
    /** Give an account's place back once it left. Releasing one never held, or released, does nothing. */
    release: {
      args: { reservation: Schema.String, workspaceId: WorkspaceId },
      success: {},
    },
  },
  {
    description:
      "Billing's places for accounts: reserved before an account is added, released when it leaves.",
  },
) {}

/** The name of an account's place in its plan. */
export const reservationOf = (accountId: string): string => `social-account:${accountId}`;
