import * as Domain from "@alchemy.run/domain";
import { Preferences } from "../Preferences/Preferences.aggregate.ts";

/** Removes a forgotten person's choices and digests. */
export class DropPreferences extends Domain.Rewrite(
  "DropPreferences",
  { of: Preferences, delete: true },
  { description: "Removes a forgotten person's choices and digests." },
) {}
