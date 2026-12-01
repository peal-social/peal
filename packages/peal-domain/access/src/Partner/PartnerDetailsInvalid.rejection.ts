import * as Domain from "@alchemy.run/domain";
import { Problem } from "./Details.ts";

/** A detail of the partner account was refused, as it was given: nothing changed. */
export class PartnerDetailsInvalid extends Domain.Rejection(
  "PartnerDetailsInvalid",
  { problem: Problem },
  {
    httpApiStatus: 422,
    description:
      "A detail of the partner account was refused: the logo is an HTTPS address, the accent colour `#RRGGBB` with a contrast of 3:1 against white, and each return origin an HTTPS origin (plain HTTP on localhost), twenty at most. Nothing changed.",
  },
) {}
