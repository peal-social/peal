/**
 * TLA-ts formal verification model of FIXED `PlatformStore.claimWebhookDlqForReplay`
 * (`WHERE replayed_at IS NULL RETURNING *`).
 */

type RequestId = "r1" | "r2";

let dlqReplayed = false;
let enqueuedReplays = 0;

export const claimAndReplay = (_req: RequestId) => {
  if (dlqReplayed) return;
  dlqReplayed = true;
  enqueuedReplays = enqueuedReplays + 1;
};

export const dlqReplayedAtMostOnce = () => enqueuedReplays <= 1;
