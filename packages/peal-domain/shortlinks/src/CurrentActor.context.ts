import * as Domain from "@alchemy.run/domain";
import { Actor } from "./Actor.ts";

/**
 * Who is making the current request. `Session` provides it; commands read it
 * in `decide`, views in `validate` and queries in their handler.
 */
export class CurrentActor extends Domain.RequestContext<CurrentActor>()(
  "ShortLinks/CurrentActor",
  Actor,
) {}
