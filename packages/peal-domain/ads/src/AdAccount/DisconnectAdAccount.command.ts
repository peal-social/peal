import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { BoostsRunning } from "../Ceiling/BoostsRunning.rejection.ts";
import { SpendingStopped } from "../Ceiling/SpendingStopped.event.ts";
import { AdAccountId } from "./AdAccount.id.ts";
import { AdAccountNotFound } from "./AdAccountNotFound.rejection.ts";

/**
 * The workspace no longer has the ad account. Its boosts and what they
 * committed stay, counted by the network's account: connecting it again
 * resets nothing.
 */
export class AdAccountDisconnected extends Domain.Event("AdAccountDisconnected", {
  workspaceId: WorkspaceId,
}) {}

/**
 * Disconnect an ad account from the workspace. Refused while a boost of the
 * workspace on it is requested, active, unconfirmed or paused, as a paused
 * campaign can run again. When the workspace held its spending, spending
 * stops with it.
 */
export class DisconnectAdAccount extends Domain.Command(
  "DisconnectAdAccount",
  {
    middleware: [Session, Audited],
    input: { adAccountId: AdAccountId },
    events: [AdAccountDisconnected, SpendingStopped],
    rejects: [MissingPermission, AdAccountNotFound, BoostsRunning],
  },
  {
    description:
      "Disconnects an ad account from the workspace. Refused while one of its boosts runs or may run; its records of money spent stay. Needs ads:manage.",
  },
) {}
