import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ImpersonationRefused } from "../ImpersonationRefused.rejection.ts";
import { ProviderId, Use } from "./Catalogue.ts";

/**
 * The workspace removed a provider; `unset` lists the uses it served, which
 * have no choice now, and `keyGeneration` the generation of the key it
 * removed (absent from removals recorded before it was kept).
 */
export class ProviderDisconnected extends Domain.Event("ProviderDisconnected", {
  provider: ProviderId,
  unset: Schema.Array(Use),
  keyGeneration: Schema.optional(Schema.Int),
}) {}

/**
 * Remove one of the workspace's own providers, and every choice made on
 * it. Its key is discarded from the store next. Removing one not connected
 * does nothing.
 */
export class DisconnectProvider extends Domain.Command(
  "DisconnectProvider",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, provider: ProviderId },
    events: [ProviderDisconnected],
    rejects: [MissingPermission, ImpersonationRefused],
  },
  {
    description:
      "Removes one of the workspace's own AI providers, its key and every use chosen on it. Needs assistant:configure.",
  },
) {}
