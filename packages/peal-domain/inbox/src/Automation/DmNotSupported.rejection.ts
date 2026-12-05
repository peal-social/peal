import * as Domain from "@alchemy.run/domain";
import { Platform } from "../Platform.ts";

/** Automated DMs (private replies) are only supported on Instagram and Facebook. */
export class DmNotSupported extends Domain.Rejection(
  "DmNotSupported",
  { platform: Platform },
  {
    httpApiStatus: 400,
    description: "Automated direct messages are only supported on Instagram and Facebook.",
  },
) {}
