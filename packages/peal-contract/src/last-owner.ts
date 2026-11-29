import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class LastOwner extends Schema.TaggedError<LastOwner>()(
  "LastOwner",
  {
    ...errorEnvelope,
    workspaces: Schema.Array(
      Schema.Struct({
        id: Schema.String.annotate({ format: "uuid" }).annotateKey({
          description: "The workspace's id.",
        }),
        name: Schema.String.annotateKey({
          description: "The workspace's name.",
        }),
      })
    ).annotateKey({
      description:
        "The workspaces the account owns alone that other members still use.",
    }),
  },
  {
    description:
      "The account is the only owner of workspaces with other members, which `workspaces` lists. Make another member an owner of each, or delete them, first.",
    httpApiStatus: 409,
  }
) {}
