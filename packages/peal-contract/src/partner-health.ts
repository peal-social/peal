import { Schema } from "effect";

import {
  OverviewChannelsSchema,
  OverviewInboxSchema,
  OverviewPostsSchema,
} from "./overview.ts";

export const CustomerHealthSchema = Schema.Struct({
  channels: Schema.NullOr(OverviewChannelsSchema).annotateKey({
    description:
      "The workspace's channels that need attention. Null for a key without `channel:read`.",
  }),
  externalId: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The partner's own id for its customer. Null when it gave none.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The workspace's id.",
  }),
  inbox: Schema.NullOr(OverviewInboxSchema).annotateKey({
    description:
      "The workspace's inbox threads that wait for an answer. Null for a key without `engagement:read`.",
  }),
  name: Schema.String.annotateKey({ description: "The workspace's name." }),
  posts: Schema.NullOr(OverviewPostsSchema).annotateKey({
    description:
      "The workspace's posts that need someone. Null for a key without `post:read`.",
  }),
}).annotate({
  description:
    "What needs attention in one of a partner's customers' workspaces. A section is null where the credential may not read it, and answers zeros when there is nothing to attend.",
  identifier: "CustomerHealth",
});

export type CustomerHealth = typeof CustomerHealthSchema.Type;

export const PartnerHealthAccountSchema = Schema.Struct({
  overPlan: Schema.NullOr(Schema.Boolean).annotateKey({
    description:
      "Whether the partner's workspaces schedule and publish nothing, as they hold more channels together than the plan allows (with no customer yet, the home workspace's own standing). Null on a server that does not bill.",
  }),
}).annotate({
  description:
    "The partner account as a whole: its workspaces share one plan and one channel count.",
  identifier: "PartnerHealthAccount",
});

export type PartnerHealthAccount = typeof PartnerHealthAccountSchema.Type;

export const PartnerHealthSchema = Schema.Struct({
  account: Schema.NullOr(PartnerHealthAccountSchema).annotateKey({
    description:
      "The partner account as a whole, on the first page only. Null on the others.",
  }),
  next: Schema.NullOr(Schema.String).annotateKey({
    description:
      "What to pass as `before` for the next page. Null on the last page.",
  }),
  total: Schema.Int.annotateKey({
    description: "How many workspaces the partner owns.",
  }),
  workspaces: Schema.Array(CustomerHealthSchema).annotateKey({
    description: "The page's workspaces, each with what needs attention.",
  }),
}).annotate({
  description:
    "A page of a partner's customers, each with what needs attention.",
  identifier: "PartnerHealth",
});

export type PartnerHealth = typeof PartnerHealthSchema.Type;
