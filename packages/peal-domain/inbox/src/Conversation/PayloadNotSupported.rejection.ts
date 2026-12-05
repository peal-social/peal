import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Platform } from "../Platform.ts";

/**
 * The direct message payload (attachments, buttons, quick replies, or cards)
 * violates this platform's rules or is not supported on this platform.
 */
export class PayloadNotSupported extends Domain.Rejection(
  "PayloadNotSupported",
  {
    platform: Platform,
    reason: Schema.String,
  },
  {
    httpApiStatus: 400,
    description:
      "This direct message payload is not supported or exceeds the limits on this platform (`reason`).",
  },
) {}
