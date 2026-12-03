import * as Domain from "@alchemy.run/domain";
import { Platform } from "../Platform.ts";

/** Photo attachments on comment replies are only supported on Facebook (with an HTTPS URL). */
export class AttachmentNotSupported extends Domain.Rejection(
  "AttachmentNotSupported",
  { platform: Platform },
  {
    httpApiStatus: 400,
    description:
      "Photo attachments on comment replies require an HTTPS URL and are only supported on Facebook.",
  },
) {}
