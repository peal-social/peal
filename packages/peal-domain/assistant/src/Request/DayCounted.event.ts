import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Use } from "../Provider/Catalogue.ts";
import { Regime } from "./Regime.ts";
import { RequestId } from "./Request.id.ts";

/**
 * A request counted on its pool's day: `units` of the day's quota
 * (`daily`), of the workspace's own provider's day (`own`), or, for the
 * usage reports, a request billing metered (`metered`).
 */
export class DayCounted extends Domain.Event("DayCounted", {
  workspaceId: WorkspaceId,
  requestId: RequestId,
  regime: Regime,
  use: Use,
  units: Schema.Int,
}) {}
