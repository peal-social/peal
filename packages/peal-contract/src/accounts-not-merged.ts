import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const MergeRefusalSchema = Schema.Literals([
  "same",
  "partner",
  "subscribed",
  "standalone",
]).annotate({
  description:
    "Why one billing account cannot be merged into another. `same`: both are the same account. `partner`: one is a partner's account, which holds what its partner owns. `subscribed`: the account merged holds a subscription Stripe may still charge, which must end first. `standalone`: the account merged into is one workspace that a plan subscription of its own keeps alone.",
  identifier: "MergeRefusal",
});

export type MergeRefusal = typeof MergeRefusalSchema.Type;

export class AccountsNotMerged extends Schema.TaggedError<AccountsNotMerged>()(
  "AccountsNotMerged",
  {
    ...errorEnvelope,
    reason: MergeRefusalSchema.annotateKey({
      description: "Why the accounts were not merged.",
    }),
  },
  {
    description:
      "Nothing moved: the two accounts are one (`same`), one is a partner's, which holds what its partner owns (`partner`), the account merged holds a subscription Stripe may still charge, which must end first (`subscribed`), or the account merged into is one workspace a plan subscription of its own keeps alone (`standalone`).",
    httpApiStatus: 409,
  }
) {}
