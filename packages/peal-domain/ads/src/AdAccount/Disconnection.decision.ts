import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { BoostsRunning } from "../Ceiling/BoostsRunning.rejection.ts";
import { Ceiling } from "../Ceiling/Ceiling.aggregate.ts";
import { heldBy } from "../Ceiling/CeilingState.ts";
import { SpendingStopped } from "../Ceiling/SpendingStopped.event.ts";
import { manageAds } from "../Permissions.ts";
import { AdAccount } from "./AdAccount.aggregate.ts";
import { networkAccountOf, workspaceOf } from "./AdAccount.id.ts";
import { AdAccountNotFound } from "./AdAccountNotFound.rejection.ts";
import { AdAccountDisconnected, DisconnectAdAccount } from "./DisconnectAdAccount.command.ts";

/**
 * Disconnecting an account, read with the network account's ceiling: what
 * the workspace's boosts commit there says whether one still runs, and the
 * workspace's hold on its spending ends with the connection, in the same
 * step. The commitments stay: they are the account's money.
 */
export class Disconnection extends Domain.Decision(DisconnectAdAccount, {
  reads: { account: AdAccount, ceiling: Ceiling },
  keyOf: (cmd) => ({ account: cmd.adAccountId, ceiling: networkAccountOf(cmd.adAccountId) }),
  decide: Effect.fn(function* ({ account, ceiling }, cmd) {
    const workspaceId = workspaceOf(cmd.adAccountId);
    yield* memberWith(manageAds, workspaceId);
    if (account.state._tag !== "Connected")
      return yield* AdAccountNotFound.make({ adAccountId: cmd.adAccountId });
    if (heldBy(ceiling.state, workspaceId)) return yield* BoostsRunning.make();

    const spending = ceiling.state.spending;
    return [
      account.record(AdAccountDisconnected.make({ workspaceId })),
      ...(spending._tag === "On" && spending.workspaceId === workspaceId
        ? [ceiling.record(SpendingStopped.make({ cause: "disconnected" }))]
        : []),
    ];
  }),
}) {}
