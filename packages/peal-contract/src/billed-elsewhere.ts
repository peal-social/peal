import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class BilledElsewhere extends Schema.TaggedError<BilledElsewhere>()(
  "BilledElsewhere",
  {
    ...errorEnvelope,
    billingWorkspaceId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description:
        "The id of the workspace that bills the account, where its plan is ordered.",
    }),
  },
  {
    description:
      "The workspace is on a billing account that another of its workspaces bills (`billingWorkspaceId`): every workspace of the account shares that one's plan, which its members who manage billing order there. Nothing was ordered.",
    httpApiStatus: 409,
  }
) {}
