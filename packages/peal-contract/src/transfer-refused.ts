import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const TransferRefusalSchema = Schema.Literals([
  "notPayer",
  "notAnOwner",
  "samePayer",
  "partnerWorkspace",
  "subscribed",
]).annotate({
  description:
    "Why a workspace's billing cannot change hands. `notPayer`: only the workspace's payer offers it. `notAnOwner`: it goes only to another owner of the workspace. `samePayer`: that owner already pays for it. `partnerWorkspace`: a partner's workspaces stay on the partner's account. `subscribed`: the workspace bills its account with a subscription Stripe may still charge; cancel it first, or hand over another workspace.",
  identifier: "TransferRefusal",
});

export type TransferRefusal = typeof TransferRefusalSchema.Type;

export class TransferRefused extends Schema.TaggedError<TransferRefused>()(
  "TransferRefused",
  {
    ...errorEnvelope,
    reason: TransferRefusalSchema.annotateKey({
      description: "Why the billing was not offered or handed over.",
    }),
  },
  {
    description:
      "The workspace's billing was not offered, nor handed over: only its payer offers it (`notPayer`), to another owner of the workspace (`notAnOwner`) who does not already pay for it (`samePayer`); a partner's workspaces stay on the partner's account (`partnerWorkspace`); and a workspace that bills its account with a subscription Stripe may still charge is handed over once that subscription is cancelled, or another workspace is handed over instead (`subscribed`).",
    httpApiStatus: 409,
  }
) {}
