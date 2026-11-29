import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class WorkspaceBusy extends Schema.TaggedError<WorkspaceBusy>()(
  "WorkspaceBusy",
  {
    ...errorEnvelope,
    workspaceId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description: "The id of the workspace a post is being published in.",
    }),
  },
  {
    description:
      "A post of the workspace is being published. Try again once it has finished, in a few minutes.",
    httpApiStatus: 409,
  }
) {}
