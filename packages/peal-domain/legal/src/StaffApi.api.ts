import * as Domain from "@alchemy.run/domain";
import { Legal } from "./Legal.model.ts";

/**
 * What the server's staff reach: the records of the answers given to
 * authorities, and, for staff holding the legal role only, answering one
 * and reading what it hands over.
 */
export class StaffApi extends Domain.Api(
  "legal-staff",
  {
    model: Legal,
    commands: ["AnswerRequest"],
    views: [],
    streams: [],
    queries: ["Requests", "Answer", "Standing"],
  },
  {
    description:
      "Authorities' requests for what French law has Peal keep, as staff answer and review them.",
  },
) {}
