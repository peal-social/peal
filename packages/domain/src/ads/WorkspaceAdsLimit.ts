import type { AdChangeStatus } from "@peal/shared/Ads";
import * as Record from "effect/Record";
import { lengthOf } from "../publishing/WorkspacePostsLimit.ts";
import { withoutOldest } from "../shared/WorkspaceListLimits.ts";

/** How many ad changes `WorkspaceAds` lists, and how long they are together, in characters of JSON. */
export const maxListedAdProposals = 200;
export const maxAdProposalsLength = 2 * 1024 * 1024;
/** How long the ones that are still open can be together. */
export const maxOpenAdProposalsLength = 1024 * 1024;

interface ListedProposal {
  readonly status: AdChangeStatus;
}

/** Whether something is still to happen: an answer from the owner, or from the ad network. */
export const isOpenAdProposal = ({ status }: ListedProposal): boolean =>
  status === "pendingApproval" || status === "approved" || status === "executing";

/** How long ad changes are together, in characters of JSON. */
export const adProposalsLength = (proposals: Readonly<Record<string, object>>): number =>
  Object.values(proposals).reduce((length, proposal) => length + lengthOf(proposal), 0);

/**
 * Keeps the list of ad changes within its limits once `changedId` was added or changed: the oldest
 * ones that are done leave it. Proposals are refused before the open ones alone fill the list, so
 * only those sent faster than the list follows get further, and a new one is then left out.
 */
export const fitAdProposals = <Proposal extends ListedProposal>(
  proposals: Readonly<Record<string, Proposal>>,
  changedId: string,
  isNew: boolean,
): Readonly<Record<string, Proposal>> => {
  const isDone = (proposal: Proposal, id: string): boolean =>
    id !== changedId && !isOpenAdProposal(proposal);
  let kept = withoutOldest(proposals, maxListedAdProposals, isDone);
  let length = adProposalsLength(kept);
  if (length > maxAdProposalsLength) {
    kept = Record.filter(kept, (proposal, id) => {
      const leaves = length > maxAdProposalsLength && isDone(proposal, id);
      length -= leaves ? lengthOf(proposal) : 0;

      return !leaves;
    });
  }

  return isNew && (Record.size(kept) > maxListedAdProposals || length > maxAdProposalsLength)
    ? Record.remove(kept, changedId)
    : kept;
};

/**
 * What stays of a list that an earlier version let grow past the limits: the newest ad changes that
 * are still open, then the newest others.
 */
export const shortenAdProposals = <Proposal extends ListedProposal>(
  proposals: Readonly<Record<string, Proposal>>,
): Readonly<Record<string, Proposal>> => {
  const newestFirst = Object.values(proposals).toReversed();
  const staying = new Set<Proposal>();
  let length = 0;
  for (const proposal of [
    ...newestFirst.filter(isOpenAdProposal),
    ...newestFirst.filter((other) => !isOpenAdProposal(other)),
  ]) {
    length += lengthOf(proposal);
    if (length > maxAdProposalsLength || staying.size >= maxListedAdProposals) {
      break;
    }
    staying.add(proposal);
  }

  return Record.filter(proposals, (proposal) => staying.has(proposal));
};
