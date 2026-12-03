import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ProviderId } from "./Catalogue.ts";

/**
 * Where the workspaces' provider keys live, encrypted, out of every event:
 * the server implements it over its keyring and a table of its own. A key
 * is sealed for the workspace, the provider and the whole address, so a
 * key copied to another workspace or address opens as none, and the
 * server's adapters, which open it for one call and keep it no longer,
 * answer `keyUnreadable` then.
 *
 * The model asks one thing of the store: `discard` the keys of a provider
 * the workspace removed, up to the generation it removed (`upTo`), so a
 * key sealed since for a new connection stays; every one when the removal
 * was recorded before it named its generation. The store never gives a
 * discarded generation again. Saving is the server's, before `ConnectProvider`
 * (see there): a key whose command was refused, or never sent, is never
 * recorded, and the store deletes an unrecorded key older than a quarter of
 * an hour.
 */
export class Keys extends Domain.ExternalSystem(
  "Keys",
  {
    /** Delete the keys of the provider in the workspace up to generation `upTo`, or every one. Deleting none does nothing. */
    discard: {
      args: { workspaceId: WorkspaceId, provider: ProviderId, upTo: Schema.NullOr(Schema.Int) },
      success: {},
    },
  },
  { description: "The encrypted store of the keys of the providers each workspace connected." },
) {}
