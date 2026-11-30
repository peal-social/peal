import * as Domain from "@alchemy.run/domain";
import { Standing } from "../Comment/Facts.context.ts";

/** The inbox cannot read or send this social account's messages now: reconnect it with them, or the platform is not supported here. */
export class MessagesUnavailable extends Domain.Rejection(
  "MessagesUnavailable",
  { standing: Standing },
  {
    httpApiStatus: 409,
    description:
      "This social account's messages cannot be read or sent now: reconnect it granting them, or the platform is not supported.",
  },
) {}
