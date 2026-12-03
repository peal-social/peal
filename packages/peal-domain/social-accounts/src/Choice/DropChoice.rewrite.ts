import * as Domain from "@alchemy.run/domain";
import { Choice } from "./Choice.aggregate.ts";

/** Removes a choice that ended, with the profiles it offered. */
export class DropChoice extends Domain.Rewrite(
  "DropChoice",
  { of: Choice, delete: true },
  {
    description:
      "Removes a choice once it was made or ran out, with the social accounts' profiles it offered.",
  },
) {}
