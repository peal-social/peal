import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AgentMediaRejected extends Schema.TaggedError<AgentMediaRejected>()(
  "AgentMediaRejected",
  {
    ...errorEnvelope,
    mediaId: Schema.String.annotateKey({
      description:
        "The id of the attached file refused, as the message named it.",
    }),
    reason: Schema.Literals(["notFound", "notReady"]).annotateKey({
      description:
        "`notFound`: the file is not one of the workspace's media you may read. `notReady`: it is still uploading, being checked, or was refused.",
    }),
  },
  {
    description:
      "A file attached to the message cannot be used: it is not one of this workspace's media you may read (`notFound`), or it is not ready yet (`notReady`). Nothing was sent.",
    httpApiStatus: 422,
  }
) {}
