import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ClaimKey } from "./Claim.id.ts";

/**
 * Why a waiting account was not let in: the plan holds no more accounts
 * (`planLimit`), or the platform's calls are billed per use and the
 * workspace's billing does not pay for them (`paymentRequired`, X).
 */
export const RefusalReason = Schema.Literals(["planLimit", "paymentRequired"]);
export type RefusalReason = typeof RefusalReason.Type;

/**
 * The account was not let in, and was never connected: its claim, its
 * token set and its profile go (`Departure`, then `ForgetAccount`).
 */
export class AccountRefused extends Domain.Event("AccountRefused", {
  workspaceId: WorkspaceId,
  platform: Platform,
  claim: ClaimKey,
  reason: RefusalReason,
}) {}

/**
 * Turn a waiting account away, as billing refused it a place. `Admission`
 * sends it. Never refused: an account no longer waiting records nothing.
 */
export class RefuseAccount extends Domain.Command(
  "RefuseAccount",
  {
    input: { accountId: SocialAccountId, reason: RefusalReason },
    events: [AccountRefused],
  },
  { description: "Turns a waiting account away when billing refused it a place in the plan." },
) {}
