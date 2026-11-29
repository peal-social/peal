import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ReductionRefused extends Schema.TaggedError<ReductionRefused>()(
  "ReductionRefused",
  {
    ...errorEnvelope,
    reason: Schema.Literals([
      "tooManyChannels",
      "tooManyMembers",
      "unknownChannel",
      "unknownMember",
      "selfRequired",
      "ownerRequired",
      "payerRequired",
    ]).annotateKey({
      description:
        "`tooManyChannels`, `tooManyMembers`: more kept than the plan allows. `unknownChannel`, `unknownMember`: something kept is not the workspace's. `selfRequired`: whoever chooses is not among the members kept. `ownerRequired`: an owner was removed by someone who is not one. `payerRequired`: the owner who pays for the workspace is not among the members kept.",
    }),
  },
  {
    description:
      "The choice of what stays was refused, and nothing was removed: more channels or members kept than the plan allows (`tooManyChannels`, `tooManyMembers`), something kept that is not the workspace's (`unknownChannel`, `unknownMember`), whoever chooses not among the members kept (`selfRequired`), an owner removed by someone who is not one (`ownerRequired`), or the owner who pays for the workspace not among the members kept (`payerRequired`): they hand it to another payer first.",
    httpApiStatus: 409,
  }
) {}
