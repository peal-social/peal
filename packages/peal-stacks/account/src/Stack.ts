import * as Alchemy from "alchemy";

/**
 * What the Account stack gives the stacks after it: the main zone's id, the
 * short-link zone's, and the Access policies every environment's
 * applications use. The Environment stack reads them through this handle,
 * at its own deploy, from the Account stack's last deployed state.
 */
export interface AccountOutputs {
  readonly zoneId: string;
  readonly linkZoneId: string;
  readonly ownerPolicyId: string;
  readonly publicCallbacksPolicyId: string;
  readonly oneTimePinId: string;
}

/**
 * The Account stack's one stage. It is named after the Pulumi stack it
 * replaces.
 */
export const accountStage = "peal";

/** The typed handle of the Account stack (`yield* Account.stage.peal`). */
export class Account extends Alchemy.Stack<
  Account,
  AccountOutputs,
  typeof accountStage
>()("Account") {}
