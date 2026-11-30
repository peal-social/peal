import { ReconnectTelling, ReconnectTellingLive } from "./AdAccount/ReconnectTelling.policy.ts";
import { Announcing, AnnouncingLive } from "./Boost/Announcing.policy.ts";
import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Account, AccountLive } from "./AdAccount/Account.view.ts";
import { AccountLedger, AccountLedgerLive } from "./AdAccount/AccountLedger.projection.ts";
import { Accounts, AccountsLive } from "./AdAccount/Accounts.query.ts";
import { AdAccount } from "./AdAccount/AdAccount.aggregate.ts";
import { Connection } from "./AdAccount/Connection.aggregate.ts";
import { Disconnection } from "./AdAccount/Disconnection.decision.ts";
import { Reconnection, ReconnectionLive } from "./AdAccount/Reconnection.policy.ts";
import { Boost } from "./Boost/Boost.aggregate.ts";
import { Booking } from "./Boost/Booking.decision.ts";
import { BoostLedger, BoostLedgerLive } from "./Boost/BoostLedger.projection.ts";
import { Boosts, BoostsLive } from "./Boost/Boosts.query.ts";
import { Details, DetailsLive } from "./Boost/Details.view.ts";
import { Ending, EndingLive } from "./Boost/Ending.policy.ts";
import { Placing } from "./Boost/Placing.view.ts";
import { Authorization } from "./Ceiling/Authorization.decision.ts";
import { Ceiling } from "./Ceiling/Ceiling.aggregate.ts";
import { Commitments, CommitmentsLive } from "./Ceiling/Commitments.policy.ts";
import { Revocation } from "./Ceiling/Revocation.decision.ts";
import { Spending, SpendingLive } from "./Ceiling/Spending.view.ts";
import { Activation } from "./Placement/Activation.decision.ts";
import { Dispatch, DispatchLive } from "./Placement/Dispatch.policy.ts";
import { Placement, PlacementLive } from "./Placement/Placement.saga.ts";
import { Release, ReleaseLive } from "./Placement/Release.policy.ts";
import { Stopping, StoppingLive } from "./Placement/Stopping.saga.ts";
import { Stops, StopsLive } from "./Placement/Stops.policy.ts";
import { Campaigns, CampaignsLive } from "./Reads/Campaigns.query.ts";
import { Forgetting, ForgettingLive } from "./Reads/Forgetting.policy.ts";
import { Syncing, SyncingLive } from "./Reads/Syncing.policy.ts";

/**
 * Peal's ads: the ad accounts a workspace connects, the monthly ceiling an
 * owner allows each to spend, and boosts of the workspace's published
 * posts, counted against that ceiling and placed at the network once.
 */
export class Ads extends Domain.Model(
  "Ads",
  {
    aggregates: [Connection, AdAccount, Ceiling, Boost],
    decisions: [Booking, Authorization, Revocation, Disconnection, Activation],
    views: [Account, Spending, Details, Placing],
    policies: [Dispatch, Commitments, Ending, Release, Stops, Forgetting, Reconnection, Syncing, Announcing, ReconnectTelling],
    projections: [AccountLedger, BoostLedger],
    sagas: [Placement, Stopping],
    queries: [Campaigns, Accounts, Boosts],
  },
  {
    description:
      "Ad accounts, the monthly ceiling each may spend through Peal, and boosts of published posts placed at the network once.",
  },
) {}

/**
 * The policies, the saga and who may read each guarded view. They require
 * the `Network` and `Posts` external systems, the `Announcements` port, the `Gate`, the `Settings`,
 * the `Insights` store, and the indexes the projections write
 * (`AccountIndex`, `BoostIndex`).
 */
export const AdsHandlers = Layer.mergeAll(
  AnnouncingLive,
  ReconnectTellingLive,
  AccountLive,
  SpendingLive,
  DetailsLive,
  DispatchLive,
  CommitmentsLive,
  EndingLive,
  ReleaseLive,
  PlacementLive,
  StopsLive,
  StoppingLive,
  ForgettingLive,
  ReconnectionLive,
  CampaignsLive,
  SyncingLive,
  AccountLedgerLive,
  AccountsLive,
  BoostLedgerLive,
  BoostsLive,
);
