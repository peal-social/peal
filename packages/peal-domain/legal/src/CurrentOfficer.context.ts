import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * Whether the staff member making the request holds the legal role, beside
 * being staff: only they handle an authority's request. The `Officer`
 * middleware provides it, read fresh on every request; it is `false` for
 * anyone who is not staff.
 */
export class CurrentOfficer extends Domain.RequestContext<CurrentOfficer>()(
  "Peal/Legal/CurrentOfficer",
  Schema.Struct({ officer: Schema.Boolean }),
) {}
