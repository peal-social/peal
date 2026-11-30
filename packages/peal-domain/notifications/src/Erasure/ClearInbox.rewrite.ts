import * as Domain from "@alchemy.run/domain";
import { Inbox } from "../Inbox/Inbox.aggregate.ts";

/** Removes what a forgotten person read, keeping only that they were forgotten. */
export class ClearInbox extends Domain.Rewrite(
  "ClearInbox",
  { of: Inbox, events: { NoticeRead: () => null, AllRead: () => null } },
  { description: "Removes what a forgotten person read." },
) {}
