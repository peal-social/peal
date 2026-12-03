import * as Domain from "@alchemy.run/domain";
import { JournalDay } from "./JournalDay.aggregate.ts";

/** Removes a journal's day whose year is over, and, through `JournalPurge`, its connections. */
export class DropJournalDay extends Domain.Rewrite(
  "DropJournalDay",
  { of: JournalDay, delete: true },
  {
    description:
      "Removes a day of the connection journal, with its connections, once its year is over.",
  },
) {}
