import type { Actor } from "@peal/domain";
import type { PealEmail } from "@peal/emails";
import type { AdChangeKind, AdNetwork } from "@peal/shared/Ads";
import { formatMinorUnits } from "@peal/shared/Ads";
import * as Match from "effect/Match";

const KINDS_RUN_AS_WRITTEN: ReadonlySet<AdChangeKind> = new Set([
  "addNegativeKeyword",
  "boostOrganicPost",
  "createPausedCampaign",
]);

/** Names who sent a proposal from the credential the server checked, never from the proposal. */
const describeProposer = (actor: Actor | undefined): string =>
  actor?._tag === "Member"
    ? Match.value(actor.via).pipe(
        Match.tagsExhaustive({
          ApiKey: (via) => `an agent or app using API key ${via.apiKeyId}`,
          OAuthMcp: (via) => `an agent connected as ${via.clientId}`,
          Session: () => `${actor.email ?? actor.userId} (team member)`,
        }),
      )
    : "unknown";

/** The approval email of an ad change, written from the values that run once an owner approves. */
export const adChangeApprovalEmail = (input: {
  readonly actor: Actor | undefined;
  readonly currency: string | undefined;
  readonly currentDailyBudgetCents: number | undefined;
  readonly proposal: {
    readonly kind: AdChangeKind;
    readonly network: AdNetwork;
    readonly proposedDailyBudgetCents: number;
    readonly proposedValue: string;
    readonly rationale: string;
    readonly targetRef: string;
  };
  readonly reviewUrl: string;
  readonly workspaceName: string;
}): Extract<PealEmail, { readonly kind: "adChangePendingApproval" }> => {
  const { currency, proposal } = input;
  const amount = (minorUnits: number): string =>
    currency === undefined
      ? `${String(minorUnits)} in the account's smallest currency unit`
      : formatMinorUnits(minorUnits, currency);
  const setsNoBudget = proposal.kind === "pauseCampaign" || proposal.kind === "addNegativeKeyword";

  return {
    changeKind: proposal.kind,
    currentDailyBudget:
      input.currentDailyBudgetCents !== undefined && input.currentDailyBudgetCents > 0
        ? amount(input.currentDailyBudgetCents)
        : null,
    dailyBudget: setsNoBudget ? null : amount(proposal.proposedDailyBudgetCents),
    kind: "adChangePendingApproval",
    network: proposal.network,
    proposedBy: describeProposer(input.actor),
    rationale: proposal.rationale,
    reviewUrl: input.reviewUrl,
    targetRef: proposal.targetRef,
    writtenValue: KINDS_RUN_AS_WRITTEN.has(proposal.kind) ? proposal.proposedValue : null,
    workspaceName: input.workspaceName,
  };
};
