import * as Domain from "@alchemy.run/domain";
import { Outbox } from "../Email/Outbox.aggregate.ts";

/** Removes a forgotten person's emails of notices. */
export class DropOutbox extends Domain.Rewrite(
  "DropOutbox",
  { of: Outbox, delete: true },
  { description: "Removes a forgotten person's emails of notices." },
) {}
