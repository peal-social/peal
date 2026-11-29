import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ConnectedAppNotFound extends Schema.TaggedError<ConnectedAppNotFound>()(
  "ConnectedAppNotFound",
  { ...errorEnvelope },
  {
    description:
      "No application with this client id has access to the account.",
    httpApiStatus: 404,
  }
) {}
