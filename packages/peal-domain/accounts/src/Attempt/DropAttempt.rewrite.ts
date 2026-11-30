import * as Domain from "@alchemy.run/domain";
import { Attempt } from "./Attempt.aggregate.ts";

/** Removes a sign-in that ended, with who started it. */
export class DropAttempt extends Domain.Rewrite(
  "DropAttempt",
  { of: Attempt, delete: true },
  { description: "Removes a sign-in once it was finished or ran out." },
) {}
