/**
 * TLA-ts formal verification model of how `claimDueJobs` shares job slots between holders: the one
 * with the fewest running jobs is next, then the one served least recently, and nobody runs more
 * than its share. `busyA` and `busyB` always have more jobs, all older than the customer's.
 */

type Holder = "busyA" | "busyB" | "customer";

const SLOTS = 3;
const SHARE = 2;

let runningA = 0;
let runningB = 0;
let runningCustomer = 0;
// 0 is the holder served least recently, 2 the one served last.
let rankA = 0;
let rankB = 1;
let rankCustomer = 2;
let customerJobs = 0;
let servedBeforeCustomer = 0;

const turnOf = (running: number, rank: number) => running * 3 + rank;

const claim = (holder: Holder) => {
  let rank = rankCustomer;
  if (holder === "busyA") rank = rankA;
  if (holder === "busyB") rank = rankB;
  if (rankA > rank) rankA = rankA - 1;
  if (rankB > rank) rankB = rankB - 1;
  if (rankCustomer > rank) rankCustomer = rankCustomer - 1;
  if (holder === "busyA") {
    rankA = 2;
    runningA = runningA + 1;
  } else if (holder === "busyB") {
    rankB = 2;
    runningB = runningB + 1;
  } else {
    rankCustomer = 2;
    runningCustomer = runningCustomer + 1;
    customerJobs = customerJobs - 1;
  }
};

export const customerJobBecomesDue = () => {
  if (customerJobs > 0) return;
  customerJobs = 1;
  servedBeforeCustomer = 0;
};

export const claimNext = () => {
  if (runningA + runningB + runningCustomer >= SLOTS) return;

  const turnA = runningA < SHARE ? turnOf(runningA, rankA) : 100;
  const turnB = runningB < SHARE ? turnOf(runningB, rankB) : 100;
  const turnCustomer =
    customerJobs > 0 && runningCustomer < SHARE ? turnOf(runningCustomer, rankCustomer) : 100;

  if (turnCustomer < turnA && turnCustomer < turnB) {
    claim("customer");
    return;
  }
  if (turnA === 100 && turnB === 100) return;
  if (customerJobs > 0 && runningCustomer === 0) {
    servedBeforeCustomer = servedBeforeCustomer + 1;
  }
  claim(turnA < turnB ? "busyA" : "busyB");
};

/** Also a post whose turn is over: it gives its slot back and is due again for its other accounts. */
export const jobEnds = (holder: Holder) => {
  if (holder === "busyA" && runningA > 0) runningA = runningA - 1;
  if (holder === "busyB" && runningB > 0) runningB = runningB - 1;
  if (holder === "customer" && runningCustomer > 0) runningCustomer = runningCustomer - 1;
};

export const nobodyRunsMoreThanItsShare = () =>
  runningA <= SHARE && runningB <= SHARE && runningCustomer <= SHARE;

export const customerWaitsForOneJobOfEachOther = () => servedBeforeCustomer <= 2;
