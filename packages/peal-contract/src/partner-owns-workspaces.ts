import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class PartnerOwnsWorkspaces extends Schema.TaggedError<PartnerOwnsWorkspaces>()(
  "PartnerOwnsWorkspaces",
  {
    ...errorEnvelope,
    owned: Schema.Int.annotateKey({
      description: "How many workspaces the partner account still owns.",
    }),
  },
  {
    description:
      "The workspace's partner account still owns `owned` workspaces: delete each through the partner API first. Nothing was deleted.",
    httpApiStatus: 409,
  }
) {}
