import * as Domain from "@alchemy.run/domain";

/** The social account's messages are off in the workspace: turn them on first. */
export class MessagesOff extends Domain.Rejection(
  "MessagesOff",
  {},
  {
    httpApiStatus: 409,
    description: "This social account's messages are off. A member turns them on first.",
  },
) {}
