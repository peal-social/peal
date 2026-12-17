import * as Domain from "@alchemy.run/domain";
import { Actor } from "./Actor.ts";

/** Caller identity carried across commands, views, queries, and cluster hops. */
export class CurrentActor extends Domain.RequestContext<CurrentActor>()(
  "Peal/CurrentActor",
  Actor,
) {}
