import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** No notice of that id was told to the person. */
export class NoticeNotFound extends Domain.Rejection(
  "NoticeNotFound",
  { noticeId: Schema.String },
  { httpApiStatus: 404, description: "No notice of that id was told to you." },
) {}
