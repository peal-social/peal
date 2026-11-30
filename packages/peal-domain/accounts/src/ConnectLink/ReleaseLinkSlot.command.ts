import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectLinkId } from "./ConnectLink.id.ts";

/** The link no longer waits: its place among the workspace's links is free. */
export class LinkSlotReleased extends Domain.Event("LinkSlotReleased", { linkId: ConnectLinkId }) {}

/**
 * Free a link's place once it is over. `LinkLifetime` sends it. Never
 * refused; a place already free stays free.
 */
export class ReleaseLinkSlot extends Domain.Command(
  "ReleaseLinkSlot",
  {
    input: { workspaceId: WorkspaceId, linkId: ConnectLinkId },
    events: [LinkSlotReleased],
  },
  { description: "Frees a connect link's place among its workspace's links once it is over." },
) {}
