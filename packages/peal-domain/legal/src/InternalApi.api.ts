import * as Domain from "@alchemy.run/domain";
import { Legal } from "./Legal.model.ts";

/**
 * What the server and the other models reach, in process only: the access
 * model's closure holds an account's identification before erasing it, and
 * the connection journal's middleware opens each day it writes to. It has
 * no middleware, so it must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "legal-internal",
  {
    model: Legal,
    commands: ["PlaceHold", "OpenJournalDay"],
    views: [],
    streams: [],
    queries: ["Held"],
  },
  { description: "What the law has Peal keep, as the server records it, in process." },
) {}
