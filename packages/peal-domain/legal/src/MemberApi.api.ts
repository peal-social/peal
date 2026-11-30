import * as Domain from "@alchemy.run/domain";
import { Legal } from "./Legal.model.ts";

/** What a person reaches: their own connections the law has Peal keep. */
export class MemberApi extends Domain.Api(
  "legal",
  { model: Legal, commands: [], views: [], streams: [], queries: ["Connections"] },
  {
    description:
      "What French law has Peal keep about the caller: their own requests that created, changed or deleted content, kept a year each.",
  },
) {}
