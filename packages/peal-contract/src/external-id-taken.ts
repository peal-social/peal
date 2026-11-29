import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ExternalIdTaken extends Schema.TaggedError<ExternalIdTaken>()(
  "ExternalIdTaken",
  {
    ...errorEnvelope,
    workspaceId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description:
        "The id of the partner's workspace that has this external id.",
    }),
  },
  {
    description:
      "Another workspace of the partner has this external id: `workspaceId` is that workspace. Nothing was created or changed.",
    httpApiStatus: 409,
  }
) {}
