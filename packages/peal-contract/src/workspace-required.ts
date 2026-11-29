import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class WorkspaceRequired extends Schema.TaggedError<WorkspaceRequired>()(
  "WorkspaceRequired",
  { ...errorEnvelope },
  {
    description:
      "The request names no workspace, and its credential belongs to none: send the workspace's id in the `Peal-Workspace` header, as a session, the command line's sign-in and a partner key do. An API key or an application bound to a workspace need not. Nothing was done.",
    httpApiStatus: 400,
  }
) {}
