import type { AdAccountStatus, AdChangeStatus } from "@peal/shared/Ads";
import * as Record from "effect/Record";
import { lengthOf } from "../publishing/WorkspacePostsLimit.ts";
import { withoutOldest } from "../shared/WorkspaceListLimits.ts";

/** How many ad changes `WorkspaceAds` lists, and how long they are together, in characters of JSON. */
export const maxListedAdProposals = 200;
export const maxAdProposalsLength = 2 * 1024 * 1024;
/** How long the ones that are still open can be together. */
export const maxOpenAdProposalsLength = 1024 * 1024;
/** How many ad accounts `WorkspaceAds` lists, with the disconnected ones that are cleaned up. */
export const maxListedAdAccounts = 200;
/** Longest reason of a failure on a listed ad change, in UTF-16 code units. */
export const maxAdFailureReasonLength = 500;
/** The name of an ad account once what the network said about it is removed. */
export const cleanedUpAdAccountName = "Disconnected ad account";

interface ListedProposal {
  readonly status: AdChangeStatus;
}

/** Whether something is still to happen: an answer from the owner, or from the ad network. */
export const isOpenAdProposal = ({ status }: ListedProposal): boolean =>
  status === "pendingApproval" ||
  status === "approved" ||
  status === "executing" ||
  status === "outcomeUnknown";

interface ListedAccount {
  readonly currentMonthSpendCents: number;
  readonly displayName: string;
  readonly status: AdAccountStatus;
}

/** Whether an ad account is disconnected, and nothing the ad network said about it is left. */
export const isCleanedUpAdAccount = (account: ListedAccount): boolean =>
  account.status === "disconnected" &&
  account.currentMonthSpendCents === 0 &&
  account.displayName === cleanedUpAdAccountName;

/**
 * Keeps the list of ad accounts within its limit once `connectedId` was connected: the oldest ones
 * that are cleaned up leave it. The others stay, because the hourly cleanup finds them here. An
 * account is refused before the others alone fill the list, so only those sent faster than the list
 * follows get further, and a new one is then left out.
 */
export const fitAdAccounts = <Account extends ListedAccount>(
  accounts: Readonly<Record<string, Account>>,
  connectedId: string,
  isNew: boolean,
): Readonly<Record<string, Account>> => {
  const kept = withoutOldest(accounts, maxListedAdAccounts, isCleanedUpAdAccount);

  return isNew && Record.size(kept) > maxListedAdAccounts ? Record.remove(kept, connectedId) : kept;
};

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

/** The newest entries that come first, then the newest others, up to `max` and `maxLength`. */
const newestOf = <Entry extends WeakKey>(
  list: Readonly<Record<string, Entry>>,
  {
    comesFirst,
    max,
    maxLength,
  }: {
    readonly comesFirst: (entry: Entry) => boolean;
    readonly max: number;
    readonly maxLength: number;
  },
): Readonly<Record<string, Entry>> => {
  const newestFirst = Object.values(list).toReversed();
  const staying = new Set<Entry>();
  let length = 0;
  for (const entry of [
    ...newestFirst.filter(comesFirst),
    ...newestFirst.filter((other) => !comesFirst(other)),
  ]) {
    length += lengthOf(entry);
    if (length > maxLength || staying.size >= max) {
      break;
    }
    staying.add(entry);
  }

  return Record.filter(list, (entry) => staying.has(entry));
};

/**
 * What stays of a list that an earlier version let grow past the limits: the newest ad changes that
 * are still open, then the newest others.
 */
export const shortenAdProposals = <Proposal extends ListedProposal>(
  proposals: Readonly<Record<string, Proposal>>,
): Readonly<Record<string, Proposal>> =>
  newestOf(proposals, {
    comesFirst: isOpenAdProposal,
    max: maxListedAdProposals,
    maxLength: maxAdProposalsLength,
  });

/**
 * The same for ad accounts: the newest that are connected, then the newest others. Their number is
 * no reason to drop one that works. Thousands of them fit, unless they were made to take up room.
 */
export const shortenAdAccounts = <Account extends ListedAccount>(
  accounts: Readonly<Record<string, Account>>,
): Readonly<Record<string, Account>> =>
  newestOf(accounts, {
    comesFirst: ({ status }) => status !== "disconnected",
    max: Number.POSITIVE_INFINITY,
    maxLength: maxAdProposalsLength,
  });
