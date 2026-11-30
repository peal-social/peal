import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { DigestDispatch, DigestDispatchLive } from "./Digest/DigestDispatch.policy.ts";
import { DigestTiming, DigestTimingLive } from "./Digest/DigestTiming.policy.ts";
import { SendDigest, SendDigestLive } from "./Digest/SendDigest.saga.ts";
import { Dispatch, DispatchLive } from "./Email/Dispatch.policy.ts";
import { Mailing, MailingLive } from "./Email/Mailing.policy.ts";
import { Outbox } from "./Email/Outbox.aggregate.ts";
import { SendEmail, SendEmailLive } from "./Email/SendEmail.saga.ts";
import { Window, WindowLive } from "./Email/Window.policy.ts";
import { ClearInbox } from "./Erasure/ClearInbox.rewrite.ts";
import { DropNotice } from "./Erasure/DropNotice.rewrite.ts";
import { DropOutbox } from "./Erasure/DropOutbox.rewrite.ts";
import { DropPreferences } from "./Erasure/DropPreferences.rewrite.ts";
import { DropWelcome } from "./Erasure/DropWelcome.rewrite.ts";
import { EraseNotices, EraseNoticesLive } from "./Erasure/EraseNotices.saga.ts";
import { ErasePerson, ErasePersonLive } from "./Erasure/ErasePerson.saga.ts";
import { Erasure } from "./Erasure/Erasure.aggregate.ts";
import { Forgetting, ForgettingLive } from "./Erasure/Forgetting.policy.ts";
import { WorkspaceErasure, WorkspaceErasureLive } from "./Erasure/WorkspaceErasure.policy.ts";
import { Inbox } from "./Inbox/Inbox.aggregate.ts";
import { List, ListLive } from "./Inbox/List.query.ts";
import { NoticeLedger, NoticeLedgerLive } from "./Inbox/NoticeLedger.projection.ts";
import { ReadLedger, ReadLedgerLive } from "./Inbox/ReadLedger.projection.ts";
import { Reading } from "./Inbox/Reading.decision.ts";
import { Unread, UnreadLive } from "./Inbox/Unread.query.ts";
import { Addressing } from "./Notice/Addressing.decision.ts";
import { Notice } from "./Notice/Notice.aggregate.ts";
import { Recipients, RecipientsLive } from "./Notice/Recipients.policy.ts";
import { Retention, RetentionLive } from "./Notice/Retention.policy.ts";
import { Tombstone, TombstoneLive } from "./Notice/Tombstone.compaction.ts";
import { Choices, ChoicesLive } from "./Preferences/Choices.view.ts";
import { Preferences } from "./Preferences/Preferences.aggregate.ts";
import { Welcome } from "./Welcome/Welcome.aggregate.ts";
import { Welcoming, WelcomingLive } from "./Welcome/Welcoming.policy.ts";
import { WelcomeTiming, WelcomeTimingLive } from "./Welcome/WelcomeTiming.policy.ts";

/**
 * Peal's notifications: what a workspace's members are told of the facts
 * other models record, once each, in the app and by email for those who
 * want it, gathered a few minutes into one email; each person's choices;
 * the weekly digest; and a new account's welcome. A notice is kept 180
 * days, then only its id, so it is still told once.
 */
export class Notifications extends Domain.Model(
  "Notifications",
  {
    aggregates: [Notice, Inbox, Preferences, Outbox, Welcome, Erasure],
    decisions: [Addressing, Reading],
    views: [Choices],
    policies: [
      Recipients,
      Retention,
      Mailing,
      Window,
      Dispatch,
      DigestTiming,
      DigestDispatch,
      WelcomeTiming,
      Welcoming,
      Forgetting,
      WorkspaceErasure,
    ],
    projections: [NoticeLedger, ReadLedger],
    sagas: [SendEmail, SendDigest, ErasePerson, EraseNotices],
    queries: [List, Unread],
    rewrites: [DropNotice, ClearInbox, DropPreferences, DropOutbox, DropWelcome],
    compactions: [Tombstone],
  },
  {
    description:
      "What members are told of what happened in their workspaces, in the app and by email, their choices, the weekly digest and the welcome.",
  },
) {}

/**
 * The guarded view, the policies, the sagas, the projections and the
 * queries. They require the `Members`, `Readers` and `Mailer` external
 * systems and the `NoticeIndex`.
 */
export const NotificationsHandlers = Layer.mergeAll(
  ChoicesLive,
  RecipientsLive,
  RetentionLive,
  TombstoneLive,
  MailingLive,
  WindowLive,
  DispatchLive,
  DigestTimingLive,
  DigestDispatchLive,
  WelcomeTimingLive,
  WelcomingLive,
  ForgettingLive,
  WorkspaceErasureLive,
  SendEmailLive,
  SendDigestLive,
  ErasePersonLive,
  EraseNoticesLive,
  NoticeLedgerLive,
  ReadLedgerLive,
  ListLive,
  UnreadLive,
);
