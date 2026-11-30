import * as Domain from "@alchemy.run/domain";
import { ConnectLink } from "./ConnectLink.aggregate.ts";

/** Removes a connect link over for 30 days, with who made it and where it returned. */
export class DropLink extends Domain.Rewrite(
  "DropLink",
  { of: ConnectLink, delete: true },
  { description: "Removes a connect link once it has been over for 30 days." },
) {}
