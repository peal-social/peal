/**
 * TLA-ts formal verification model of FIXED `packages/server/src/db/OperationalStore.ts`:
 * - `completeJob(jobId, expectedAttempt)` and `failJob(jobId, reason, retryAtMs, expectedAttempt)`
 *   enforce fencing token `status === "running" && attempts === expectedAttempt`.
 * - `claimDueJobs` reaps expired final-attempt zombie jobs (`attempts >= maxAttempts`) to `"failed"`.
 */

type JobStatus = "pending" | "running" | "completed" | "failed";
type WorkerId = "w1" | "w2";

let jobStatus: JobStatus = "pending";
let attempts = 0;
let leaseExpired = false;
let currentLeaseHolder: "none" | WorkerId = "none";
let w1Attempt = 0; // 0 = idle
let w2Attempt = 0; // 0 = idle
let staleOverwroteActiveLease = false;

export const claimDueJob = (worker: WorkerId) => {
  if (worker === "w1" && w1Attempt !== 0) return;
  if (worker === "w2" && w2Attempt !== 0) return;

  // Zombie reaper runs first inside claimDueJobs
  if (jobStatus === "running" && leaseExpired && attempts >= 2) {
    jobStatus = "failed";
    leaseExpired = false;
    currentLeaseHolder = "none";
    return;
  }

  const canClaimPending = jobStatus === "pending";
  const canClaimStale = jobStatus === "running" && leaseExpired && attempts < 2;
  if (!canClaimPending && !canClaimStale) return;

  jobStatus = "running";
  attempts = attempts + 1;
  leaseExpired = false;
  currentLeaseHolder = worker;
  if (worker === "w1") {
    w1Attempt = attempts;
  } else {
    w2Attempt = attempts;
  }
};

export const expireLease = () => {
  if (jobStatus !== "running" || leaseExpired) return;
  leaseExpired = true;
};

export const failJobWithFencing = (worker: WorkerId) => {
  const heldAttempt = worker === "w1" ? w1Attempt : w2Attempt;
  if (heldAttempt === 0) return;

  if (worker === "w1") {
    w1Attempt = 0;
  } else {
    w2Attempt = 0;
  }

  // Enforced fencing token: WHERE status = 'running' AND attempts = expectedAttempt
  if (jobStatus !== "running" || attempts !== heldAttempt) return;

  if (currentLeaseHolder !== "none" && currentLeaseHolder !== worker) {
    staleOverwroteActiveLease = true;
  }

  jobStatus = attempts < 2 ? "pending" : "failed";
  leaseExpired = false;
  currentLeaseHolder = "none";
};

export const completeJobWithFencing = (worker: WorkerId) => {
  const heldAttempt = worker === "w1" ? w1Attempt : w2Attempt;
  if (heldAttempt === 0) return;

  if (worker === "w1") {
    w1Attempt = 0;
  } else {
    w2Attempt = 0;
  }

  // Enforced fencing token: WHERE status = 'running' AND attempts = expectedAttempt
  if (jobStatus !== "running" || attempts !== heldAttempt) return;

  if (currentLeaseHolder !== "none" && currentLeaseHolder !== worker) {
    staleOverwroteActiveLease = true;
  }

  jobStatus = "completed";
  leaseExpired = false;
  currentLeaseHolder = "none";
};

export const noStaleLeaseOverwrite = () => !staleOverwroteActiveLease;
