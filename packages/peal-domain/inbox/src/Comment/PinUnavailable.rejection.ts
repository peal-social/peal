import * as Domain from "@alchemy.run/domain";
import { Standing } from "./Facts.context.ts";

/**
 * The comment cannot be pinned or unpinned now: either its platform has no
 * pin API (`unsupported`) or the social account needs to be reconnected
 * (`reconnect`).
 */
export class PinUnavailable extends Domain.Rejection(
  "PinUnavailable",
  { standing: Standing },
  {
    httpApiStatus: 409,
    description: "The social account cannot pin or unpin comments on this platform now.",
  },
) {}
