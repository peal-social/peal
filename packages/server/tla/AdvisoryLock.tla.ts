/**
 * TLA-ts formal verification model of FIXED `packages/server/src/auth/AdvisoryLock.ts`:
 * - In-process `Semaphore(1)` prevents intra-process re-entrancy.
 * - `sql.reserve` pins one dedicated connection so `pg_advisory_lock` and `pg_advisory_unlock`
 *   ALWAYS execute on the exact same PostgreSQL session connection.
 * - Fails closed on reserve/acquire error (never executes `effect` unlocked).
 */

type RequestId = "r1" | "r2";
type ConnId = "c1" | "c2";
type Phase = "idle" | "inCS" | "done";

let phaseR1: Phase = "idle";
let phaseR2: Phase = "idle";
let connR1: "none" | ConnId = "none";
let connR2: "none" | ConnId = "none";
let lockOwner: "none" | ConnId = "none";
let lockCountC1 = 0;
let lockCountC2 = 0;
let localSemHeld = false;

export const acquirePinned = (req: RequestId, conn: ConnId) => {
  if (localSemHeld) return;
  if (req === "r1" && phaseR1 !== "idle") return;
  if (req === "r2" && phaseR2 !== "idle") return;
  // Connection already reserved by another request cannot be reserved from pool
  if (connR1 === conn || connR2 === conn) return;
  // PostgreSQL session advisory lock blocks if held by another connection
  if (lockOwner !== "none" && lockOwner !== conn) return;

  localSemHeld = true;
  lockOwner = conn;
  if (conn === "c1") {
    lockCountC1 = lockCountC1 + 1;
  } else {
    lockCountC2 = lockCountC2 + 1;
  }

  if (req === "r1") {
    phaseR1 = "inCS";
    connR1 = conn;
  } else {
    phaseR2 = "inCS";
    connR2 = conn;
  }
};

export const releasePinned = (req: RequestId) => {
  if (req === "r1" && phaseR1 !== "inCS") return;
  if (req === "r2" && phaseR2 !== "inCS") return;

  const pinnedConn = req === "r1" ? connR1 : connR2;
  if (pinnedConn === "c1" && lockCountC1 > 0) {
    lockCountC1 = lockCountC1 - 1;
    if (lockCountC1 === 0) lockOwner = "none";
  } else if (pinnedConn === "c2" && lockCountC2 > 0) {
    lockCountC2 = lockCountC2 - 1;
    if (lockCountC2 === 0) lockOwner = "none";
  }

  if (req === "r1") {
    phaseR1 = "done";
    connR1 = "none";
  } else {
    phaseR2 = "done";
    connR2 = "none";
  }
  localSemHeld = false;
};

export const mutualExclusion = () => !(phaseR1 === "inCS" && phaseR2 === "inCS");

export const noLeakedAdvisoryLock = () =>
  phaseR1 === "inCS" || phaseR2 === "inCS" || (lockCountC1 === 0 && lockCountC2 === 0);
