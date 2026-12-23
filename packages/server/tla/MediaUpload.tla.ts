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

/** Storage joined the parts but didn't answer: the upload reopens so the same request can confirm it. */
export const joinWithoutAnswer = () => {
  if (dbStatus !== "completing") return;
  if (s3State === "aborted") conflictDetected = true;
  s3State = "completed";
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
  // Storage refuses to abort an upload whose parts are joined, so the abort fails and is undone.
  if (s3State === "completed") return;
  s3State = "aborted";
  dbStatus = "aborted";
};

export const revertFailedAbort = () => {
  if (dbStatus !== "aborting") return;
  dbStatus = "open";
};

export const noConcurrentCompleteAndAbort = () => !conflictDetected;
