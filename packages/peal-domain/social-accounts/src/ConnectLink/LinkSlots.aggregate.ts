import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectLinkId } from "./ConnectLink.id.ts";
import { LinkSlotTaken } from "./CreateLink.command.ts";
import { LinkSlotReleased, ReleaseLinkSlot } from "./ReleaseLinkSlot.command.ts";
import { maxPending } from "./Rules.ts";

/**
 * A workspace's links waiting to be used, by id: 100 at most. Every link
 * made reads it (`LinkCreation`), so two made at once cannot pass the
 * limit; a link frees its place when it is over. Ids, not a count, so a
 * place freed twice is freed once.
 */
export class LinkSlots extends Domain.Aggregate(
  "LinkSlots",
  {
    id: WorkspaceId,
    state: Schema.Struct({ pending: Schema.Array(ConnectLinkId) }),
    initial: { pending: [] },
    events: [LinkSlotTaken],
    commands: [ReleaseLinkSlot],
    keyOf: (command) => command.workspaceId,
    decide: {
      ReleaseLinkSlot: (s, cmd) =>
        s.pending.includes(cmd.linkId) ? [LinkSlotReleased.make({ linkId: cmd.linkId })] : [],
    },
    evolve: {
      LinkSlotTaken: (s, e) =>
        s.pending.includes(e.linkId) ? s : { pending: [...s.pending, e.linkId] },
      LinkSlotReleased: (s, e) => ({ pending: s.pending.filter((id) => id !== e.linkId) }),
    },
    invariants: {
      /** A workspace never has more links waiting than it may. */
      AtMostTheLimit: (s) => s.pending.length <= maxPending,
    },
  },
  { description: "A workspace's connect links waiting to be used: 100 at most." },
) {}
