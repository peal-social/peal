import * as Domain from "@alchemy.run/domain";
import { Period } from "./Period.aggregate.ts";

/** Removes a book whose retention has ended, and the views built from it. */
export class DropPeriod extends Domain.Rewrite(
  "DropPeriod",
  { of: Period, delete: true },
  { description: "Removes a customer's book of a month once its retention has ended." },
) {}
