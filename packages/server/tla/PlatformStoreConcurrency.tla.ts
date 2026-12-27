/**
 * TLA-ts formal verification model of FIXED `packages/server/src/db/PlatformStore.ts`:
 * - Atomic `upsertProfile` (`Ref.modify` / `INSERT ... ON CONFLICT (workspace_id, external_id) DO UPDATE`)
 * - Atomic `finalizeConnectSession` checking `status === "pending"` AND `expiresAt > now`
 * - Atomic `reserveIdempotencyKey` (`in_flight` reservation before executing side effects)
 */

type WorkerId = "w1" | "w2";
type SessionStatus = "pending" | "completed" | "expired";
type IdempState = "absent" | "in_flight" | "completed";

let profileCount = 0;
let sessionStatus: SessionStatus = "pending";
let sessionExpired = false;
let finalizedAfterExpiry = false;
let finalizedTwice = false;
let idempState: IdempState = "absent";
let idempExecutions = 0;
let w1HasIdempLease = false;
let w2HasIdempLease = false;

export const atomicUpsertProfile = () => {
  if (profileCount === 0) {
    profileCount = 1;
  }
};

export const tickSessionExpiry = () => {
  if (sessionExpired) return;
  sessionExpired = true;
  if (sessionStatus === "pending") {
    sessionStatus = "expired";
  }
};

export const finalizeConnectSession = () => {
  if (sessionStatus !== "pending" || sessionExpired) return;
  if (sessionExpired) finalizedAfterExpiry = true;
  if (sessionStatus === "completed") finalizedTwice = true;
  sessionStatus = "completed";
};

export const reserveIdempotencyKey = (worker: WorkerId) => {
  if (idempState !== "absent") return;
  idempState = "in_flight";
  if (worker === "w1") {
    w1HasIdempLease = true;
  } else {
    w2HasIdempLease = true;
  }
};

export const executeAndCompleteIdempotency = (worker: WorkerId) => {
  if (worker === "w1" && !w1HasIdempLease) return;
  if (worker === "w2" && !w2HasIdempLease) return;
  if (worker === "w1") {
    w1HasIdempLease = false;
  } else {
    w2HasIdempLease = false;
  }
  idempExecutions = idempExecutions + 1;
  idempState = "completed";
};

export const uniqueProfilePerExternalId = () => profileCount <= 1;

export const expiredSessionCannotFinalize = () => !finalizedAfterExpiry;

export const connectSessionFinalizedAtMostOnce = () => !finalizedTwice;

export const idempotencyAtMostOnce = () => idempExecutions <= 1;
