import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { AccountStatus } from "../AdAccount/AccountStatus.ts";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { BoostId } from "../Boost/Boost.id.ts";
import { Amount, Currency } from "../Money.ts";
import { NetworkAccountId } from "../Network.ts";
import {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "./NetworkErrors.ts";

/** An object a boost makes at its network, each made paused. */
export const ObjectKind = Schema.Literals(["campaign", "adSet", "ad"]);
export type ObjectKind = typeof ObjectKind.Type;

/** What a lookup found: the object, its absence, or nothing it can tell. */
const Looked = Schema.Union([
  Schema.TaggedStruct("Found", { objectId: Schema.String }),
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Unknown", {}),
]);

/** Whether an object runs, or nothing the network can tell. */
const Running = Schema.Union([
  Schema.TaggedStruct("Found", { running: Schema.Boolean }),
  Schema.TaggedStruct("Unknown", {}),
]);

/** What the network says of an ad account now. */
export const AccountFacts = Schema.Struct({
  currency: Currency,
  status: AccountStatus,
  spendCap: Schema.NullOr(Amount),
  amountSpent: Schema.NullOr(Amount),
});
export type AccountFacts = typeof AccountFacts.Type;

const Writes = [OutcomeUnknown, NetworkRefused, NetworkUnavailable, TokenRejected];
const Reads = [NetworkRefused, NetworkUnavailable, TokenRejected];

/**
 * The ad networks, in the model's words. The server implements it with
 * each network's adapter, every call through the account's `Gate`, with the
 * connection's token from its store. Arguments are ids only: the adapter
 * reads what to make (budget, run, targeting, the post) from the `Order`
 * view, so no amount or audience travels in a saga's history. Each call
 * names the boost's ad account too (`<network account>@<workspace>`), so
 * the server uses the token of the workspace that asked, never another
 * workspace's that connected the same account.
 *
 * - `describe` reads the account as the network has it now.
 * - `create` makes one object, paused, named `Peal boost <id>`.
 * - `find` looks an object up by that name: `Absent` only when the network
 *   says so, `Unknown` when it cannot.
 * - `setRunning` turns an object on or off: it sets a state, never adds
 *   to one, so it may be sent again.
 * - `isRunning` reads that state back.
 *
 * A write whose answer was lost fails `OutcomeUnknown`: it may have been
 * carried out, and is looked up, never sent again as it is.
 */
export class Network extends Domain.ExternalSystem(
  "Network",
  {
    describe: {
      args: { networkAccountId: NetworkAccountId, adAccountId: AdAccountId },
      success: AccountFacts,
      error: Reads,
    },
    create: {
      args: {
        networkAccountId: NetworkAccountId,
        adAccountId: AdAccountId,
        boostId: BoostId,
        object: ObjectKind,
        parentId: Schema.NullOr(Schema.String),
      },
      success: { objectId: Schema.String },
      error: Writes,
    },
    find: {
      args: {
        networkAccountId: NetworkAccountId,
        adAccountId: AdAccountId,
        boostId: BoostId,
        object: ObjectKind,
      },
      success: Looked,
      error: Reads,
    },
    setRunning: {
      args: {
        networkAccountId: NetworkAccountId,
        adAccountId: AdAccountId,
        objectId: Schema.String,
        running: Schema.Boolean,
      },
      error: Writes,
    },
    isRunning: {
      args: {
        networkAccountId: NetworkAccountId,
        adAccountId: AdAccountId,
        objectId: Schema.String,
      },
      success: Running,
      error: Reads,
    },
  },
  {
    description:
      "The ad networks: read an account, make a boost's objects paused, find them by name, turn them on or off.",
  },
) {}
