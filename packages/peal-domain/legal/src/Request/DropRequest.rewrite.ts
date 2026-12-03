import * as Domain from "@alchemy.run/domain";
import { Request } from "./Request.aggregate.ts";

/** Removes the record of an answer once its five years are over, with its row in the list. */
export class DropRequest extends Domain.Rewrite(
  "DropRequest",
  { of: Request, delete: true },
  {
    description:
      "Removes the record of an answer to an authority's request once its five years are over.",
  },
) {}
