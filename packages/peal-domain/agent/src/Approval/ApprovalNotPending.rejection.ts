import * as Domain from "@alchemy.run/domain";

/**
 * No change of the conversation waits for an answer under this id: it was
 * answered, expired, withdrawn, or not shown yet.
 */
export class ApprovalNotPending extends Domain.Rejection(
  "ApprovalNotPending",
  {},
  { httpApiStatus: 409, description: "This change no longer waits for an answer." },
) {}
