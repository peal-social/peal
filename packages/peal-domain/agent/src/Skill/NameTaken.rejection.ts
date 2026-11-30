import * as Domain from "@alchemy.run/domain";

/** Another skill the person sees has this name, whatever its case. */
export class NameTaken extends Domain.Rejection(
  "NameTaken",
  {},
  { httpApiStatus: 409, description: "Another skill you see has this name." },
) {}
