import * as Domain from "@alchemy.run/domain";

/**
 * The sign-in, or the choice, cannot be finished by this caller: none was
 * started under this state, it was finished already, it ran out, it was
 * started by someone else or in another workspace, or for another
 * platform. Every case reads the same, so a callback learns nothing about
 * sign-ins not its own.
 */
export class InvalidConnectState extends Domain.Rejection(
  "InvalidConnectState",
  {},
  {
    httpApiStatus: 400,
    description: "This sign-in cannot be finished here: start again from Peal.",
  },
) {}
