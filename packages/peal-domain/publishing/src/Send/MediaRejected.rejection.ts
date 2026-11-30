import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The platform refused a file, or Peal could not read one (`mediaUnavailable`). `code` never holds content. */
export class MediaRejected extends Domain.Rejection("MediaRejected", { code: Schema.String }) {}
