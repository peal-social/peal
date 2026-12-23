/**
 * TLA-ts formal verification model of FIXED durable multipart upload lifecycle
 * (`PlatformStore.claimUploadSessionTransition` + `PublicRestHandlers.completeMediaUpload/abortMediaUpload`).
 */

type UploadStatus = "open" | "completing" | "completed" | "aborting" | "aborted";

let dbStatus: UploadStatus = "open";
let s3State: "open" | "completed" | "aborted" = "open";
let conflictDetected = false;

export const claimComplete = () => {
  if (dbStatus !== "open") return;
  dbStatus = "completing";
};

export const finishComplete = () => {
  if (dbStatus !== "completing") return;
  if (s3State === "aborted") conflictDetected = true;
  s3State = "completed";
  dbStatus = "completed";
};

export const revertFailedComplete = () => {
  if (dbStatus !== "completing") return;
  dbStatus = "open";
};

/** The joined object isn't the declared size: it is deleted and the upload ends. */
export const rejectWrongSize = () => {
  if (dbStatus !== "completing") return;
  s3State = "aborted";
  dbStatus = "aborted";
};

export const claimAbort = () => {
  if (dbStatus !== "open") return;
  dbStatus = "aborting";
};

export const finishAbort = () => {
  if (dbStatus !== "aborting") return;
  if (s3State === "completed") conflictDetected = true;
  s3State = "aborted";
  dbStatus = "aborted";
};

export const revertFailedAbort = () => {
  if (dbStatus !== "aborting") return;
  dbStatus = "open";
};

export const noConcurrentCompleteAndAbort = () => !conflictDetected;
