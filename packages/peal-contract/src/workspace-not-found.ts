import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class WorkspaceNotFound extends Schema.TaggedError<WorkspaceNotFound>()(
  "WorkspaceNotFound",
  { ...errorEnvelope },
  {
    description:
      "No workspace with this id is open to the caller. Whether it exists for someone else is not told.",
    httpApiStatus: 404,
  }
) {}
