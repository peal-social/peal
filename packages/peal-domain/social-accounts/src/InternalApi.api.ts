import * as Domain from "@alchemy.run/domain";
import { SocialAccounts } from "./SocialAccounts.model.ts";

/**
 * What the server itself reaches, in process only: its sign-in routes
 * start and finish sign-ins, offer and make choices, and connect accounts
 * once the platform answered and the Tokens store holds the set (all with
 * the member's session, so the member's permission is checked); the gate
 * reports what calls did to tokens; platforms' data deletion requests and
 * a workspace's erasure remove accounts and end choices; the workspaces
 * model moves an account between the workspaces of one plan; the hosted
 * page of a connect link, once it matched the link's token, starts its
 * sign-ins and records what they connected; and every platform call reads
 * `Access` first. `ConnectAccount` and
 * `ReconnectAccount` carry a token set's generation the store holds, so
 * they must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "social-accounts-internal",
  {
    model: SocialAccounts,
    commands: [
      "StartAttempt",
      "CompleteAttempt",
      "OfferChoice",
      "MakeChoice",
      "ExpireChoice",
      "ConnectAccount",
      "ReconnectAccount",
      "RecordRenewal",
      "RejectToken",
      "RemoveAccount",
      "MoveAccount",
      "StartLink",
      "ContinueLink",
      "RecordLinkConnection",
    ],
    views: ["Access", "Hosted", "Holdings", "Shown", "Reconnecting"],
    streams: [],
    queries: [],
  },
  {
    description:
      "Social accounts as the server's sign-in routes, its gate and its erasures reach them, in process.",
  },
) {}
