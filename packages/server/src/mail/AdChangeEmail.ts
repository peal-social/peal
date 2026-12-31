import type { Actor, AdChangeProposalState } from "@peal/domain";
import type { PealEmail } from "@peal/emails";
import { plainMailText } from "@peal/emails";
import type { AdChangeKind } from "@peal/shared/Ads";
import { describeAdChange, formatMinorUnits } from "@peal/shared/Ads";
import * as Match from "effect/Match";

type AdChangeProposalRecord = Extract<AdChangeProposalState, { readonly _tag: "Existing" }>;

const KINDS_RUN_AS_WRITTEN: ReadonlySet<AdChangeKind> = new Set([
  "addNegativeKeyword",
  "boostOrganicPost",
  "createPausedCampaign",
]);

/**
 * Names who sent a proposal from the credential the server checked, never from the proposal, and
 * only when it is the one the domain recorded for it.
 */
const describeProposer = (actor: Actor | undefined, proposal: AdChangeProposalRecord): string => {
  if (actor?._tag !== "Member" || actor.userId !== proposal.proposedByUserId) {
    return "Unknown";
  }

  const recorded = proposal.proposedByCredentialId;

  return Match.value(actor.via).pipe(
    Match.tagsExhaustive({
      ApiKey: ({ apiKeyId }) =>
        apiKeyId === recorded
          ? `An agent or app using API key ${plainMailText(apiKeyId, 120)}`
          : "Unknown",
      OAuthMcp: ({ clientId }) =>
        clientId === recorded ? `An agent connected as ${plainMailText(clientId, 120)}` : "Unknown",
      Session: () => {
        if (recorded !== undefined) {
          return "Unknown";
        }

        return actor.email === undefined ? "A team member" : `${actor.email} (team member)`;
      },
    }),
  );
};

/** The approval email of an ad change, written from the values that run once an owner approves. */
export const adChangeApprovalEmail = (input: {
  readonly actor: Actor | undefined;
  readonly currency: string | undefined;
  readonly proposal: AdChangeProposalRecord;
  readonly reviewUrl: string;
  readonly workspaceName: string;
}): Extract<PealEmail, { readonly kind: "adChangePendingApproval" }> => {
  const { currency, proposal } = input;
  const amount = (minorUnits: number): string =>
    currency === undefined
      ? `${String(minorUnits)} in the account's smallest currency unit`
      : formatMinorUnits(minorUnits, currency);
  const setsNoBudget = proposal.kind === "pauseCampaign" || proposal.kind === "addNegativeKeyword";
  const currentDailyBudgetCents = proposal.liveBudget.dailyBudgetCents;

  return {
    changeKind: proposal.kind,
    currentDailyBudget: currentDailyBudgetCents > 0 ? amount(currentDailyBudgetCents) : null,
    dailyBudget: setsNoBudget ? null : amount(proposal.proposedDailyBudgetCents),
    kind: "adChangePendingApproval",
    network: proposal.network,
    proposedBy: describeProposer(input.actor, proposal),
    rationale: proposal.rationale,
    reviewUrl: input.reviewUrl,
    targetRef: proposal.targetRef,
    workspaceName: input.workspaceName,
    writtenValue: KINDS_RUN_AS_WRITTEN.has(proposal.kind)
      ? describeAdChange({ ...proposal, currency }).proposedValue
      : null,
  };
};
