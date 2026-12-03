import * as Domain from "@alchemy.run/domain";
import { Standing } from "./Facts.context.ts";

/** The social account cannot like or unlike on this platform now. */
export class ReactionUnavailable extends Domain.Rejection(
  "ReactionUnavailable",
  { standing: Standing },
  {
    httpApiStatus: 409,
    description: "The social account cannot like or unlike comments or posts on this platform now.",
  },
) {}
