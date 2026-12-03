import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Access } from "./Account/Access.view.ts";
import { Account } from "./Account/Account.aggregate.ts";
import { AccountLedger, AccountLedgerLive } from "./Account/AccountLedger.projection.ts";
import { Admission, AdmissionLive } from "./Account/Admission.policy.ts";
import { Announcing, AnnouncingLive } from "./Account/Announcing.policy.ts";
import { Claim } from "./Account/Claim.aggregate.ts";
import { Connection } from "./Account/Connection.decision.ts";
import { Departure, DepartureLive } from "./Account/Departure.policy.ts";
import { Details, DetailsLive } from "./Account/Details.view.ts";
import { DropAccount } from "./Account/DropAccount.rewrite.ts";
import { Forgetting, ForgettingLive } from "./Account/Forgetting.policy.ts";
import { Holdings } from "./Account/Holdings.view.ts";
import { Move } from "./Account/Move.decision.ts";
import { Reconnecting } from "./Account/Reconnecting.view.ts";
import { Roster, RosterLive } from "./Account/Roster.view.ts";
import { Shown } from "./Account/Shown.view.ts";
import { Attempt } from "./Attempt/Attempt.aggregate.ts";
import { AttemptLifetime, AttemptLifetimeLive } from "./Attempt/AttemptLifetime.policy.ts";
import { DropAttempt } from "./Attempt/DropAttempt.rewrite.ts";
import { Choice } from "./Choice/Choice.aggregate.ts";
import { ChoiceLifetime, ChoiceLifetimeLive } from "./Choice/ChoiceLifetime.policy.ts";
import { DropChoice } from "./Choice/DropChoice.rewrite.ts";
import { Offer, OfferLive } from "./Choice/Offer.view.ts";
import { ConnectLink } from "./ConnectLink/ConnectLink.aggregate.ts";
import { DropLink } from "./ConnectLink/DropLink.rewrite.ts";
import { Hosted } from "./ConnectLink/Hosted.view.ts";
import { LinkCreation } from "./ConnectLink/LinkCreation.decision.ts";
import { LinkLifetime, LinkLifetimeLive } from "./ConnectLink/LinkLifetime.policy.ts";
import { LinkSlots } from "./ConnectLink/LinkSlots.aggregate.ts";
import { LinkStatus, LinkStatusLive } from "./ConnectLink/LinkStatus.view.ts";
import { PendingLinks, PendingLinksLive } from "./ConnectLink/PendingLinks.view.ts";
import { Renewal, RenewalLive } from "./Token/Renewal.policy.ts";
import { TokenDeadlines, TokenDeadlinesLive } from "./Token/TokenDeadlines.policy.ts";

/**
 * Peal's social accounts: the accounts on social networks, the chats and
 * the websites a workspace connects, the sign-ins and connect links that connect them, and what
 * happens to their tokens, which stay out of the model in the `Tokens`
 * store.
 */
export class SocialAccounts extends Domain.Model(
  "SocialAccounts",
  {
    aggregates: [Account, Claim, Attempt, Choice, ConnectLink, LinkSlots],
    decisions: [Connection, Move, LinkCreation],
    views: [
      Details,
      Roster,
      Access,
      Offer,
      LinkStatus,
      PendingLinks,
      Hosted,
      Holdings,
      Shown,
      Reconnecting,
    ],
    policies: [
      Admission,
      Announcing,
      Departure,
      Forgetting,
      TokenDeadlines,
      Renewal,
      AttemptLifetime,
      ChoiceLifetime,
      LinkLifetime,
    ],
    projections: [AccountLedger],
    rewrites: [DropAccount, DropAttempt, DropChoice, DropLink],
  },
  {
    description:
      "The social accounts each workspace connects, their sign-ins, and the facts of their tokens.",
  },
) {}

/**
 * Who may read each guarded view, and the policies. They require the
 * `Allowance` and `Tokens` external systems, the `AccountIndex`, and the
 * `Announcements` port.
 */
export const SocialAccountsHandlers = Layer.mergeAll(
  DetailsLive,
  RosterLive,
  OfferLive,
  LinkStatusLive,
  PendingLinksLive,
  AdmissionLive,
  AnnouncingLive,
  DepartureLive,
  ForgettingLive,
  TokenDeadlinesLive,
  RenewalLive,
  AttemptLifetimeLive,
  ChoiceLifetimeLive,
  LinkLifetimeLive,
  AccountLedgerLive,
);
