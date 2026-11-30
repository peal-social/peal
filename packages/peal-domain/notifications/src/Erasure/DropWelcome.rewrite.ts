import * as Domain from "@alchemy.run/domain";
import { Welcome } from "../Welcome/Welcome.aggregate.ts";

/** Removes a forgotten person's welcome. */
export class DropWelcome extends Domain.Rewrite(
  "DropWelcome",
  { of: Welcome, delete: true },
  { description: "Removes a forgotten person's welcome." },
) {}
