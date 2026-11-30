import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Violation } from "./Violation.ts";

/** The post breaks the rules its social accounts' platforms set: each violation names what, never the content. */
export class ContentRejected extends Domain.Rejection(
  "ContentRejected",
  { violations: Schema.Array(Violation).check(Schema.isMinLength(1)) },
  {
    httpApiStatus: 422,
    description:
      "The post breaks the rules of its social accounts' platforms. Each violation names the social account, the part and what is wrong.",
  },
) {}
