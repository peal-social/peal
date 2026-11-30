import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectLinkId } from "./ConnectLink.id.ts";

/** The link ran out before it was used up. */
export class LinkExpired extends Domain.Event("LinkExpired", { workspaceId: WorkspaceId }) {}

/**
 * The deadline of a link, armed by `LinkLifetime` at its expiry. Never
 * refused; a link over already records nothing.
 */
export class ExpireLink extends Domain.Command(
  "ExpireLink",
  {
    input: { linkId: ConnectLinkId },
    events: [LinkExpired],
  },
  { description: "Ends a connect link that ran out before it was used up." },
) {}
