import * as Domain from "@alchemy.run/domain";

/** The workspace would be left without an owner. */
export class LastOwner extends Domain.Rejection(
  "LastOwner",
  {},
  {
    httpApiStatus: 409,
    description: "The workspace would be left without an owner: make someone else an owner first.",
  },
) {}
