import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** No request was received under this id. */
export class RequestNotFound extends Domain.Rejection(
  "RequestNotFound",
  { requestId: Schema.String },
  {
    httpApiStatus: 404,
    description: "No request to cancel or withdraw was received under this id.",
  },
) {}
