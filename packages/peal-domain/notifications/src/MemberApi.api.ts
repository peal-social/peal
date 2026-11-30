import * as Domain from "@alchemy.run/domain";
import { Notifications } from "./Notifications.model.ts";

/** What a person reaches of their own: their notices, what they read, and their choices. */
export class MemberApi extends Domain.Api(
  "notifications",
  {
    model: Notifications,
    commands: ["MarkRead", "MarkAllRead", "ChoosePreferences"],
    views: ["Choices"],
    streams: [],
    queries: ["List", "Unread"],
  },
  {
    description:
      "Your notices across your workspaces: list them, count the unread, mark them read, and choose which you also get by email, the weekly digest included. Yours alone: an API key reaches none of it.",
  },
) {}
