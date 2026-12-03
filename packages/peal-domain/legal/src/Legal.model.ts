import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { DropHold } from "./Hold/DropHold.rewrite.ts";
import { Held, HeldLive } from "./Hold/Held.query.ts";
import { Hold } from "./Hold/Hold.aggregate.ts";
import { HoldLedger, HoldLedgerLive } from "./Hold/HoldLedger.projection.ts";
import { HoldPurge, HoldPurgeLive } from "./Hold/HoldPurge.policy.ts";
import { HoldTerms, HoldTermsLive } from "./Hold/HoldTerms.policy.ts";
import { Connections, ConnectionsLive } from "./Journal/Connections.query.ts";
import { DropJournalDay } from "./Journal/DropJournalDay.rewrite.ts";
import { JournalDay } from "./Journal/JournalDay.aggregate.ts";
import { JournalDayExpiry, JournalDayExpiryLive } from "./Journal/JournalDayExpiry.policy.ts";
import { JournalDayRemoval, JournalDayRemovalLive } from "./Journal/JournalDayRemoval.policy.ts";
import { JournalPurge, JournalPurgeLive } from "./Journal/JournalPurge.projection.ts";
import { Answer, AnswerLive } from "./Request/Answer.query.ts";
import { AnswerCount, AnswerCountLive } from "./Request/AnswerCount.policy.ts";
import { DropRequest } from "./Request/DropRequest.rewrite.ts";
import { Request } from "./Request/Request.aggregate.ts";
import { RequestLedger, RequestLedgerLive } from "./Request/RequestLedger.projection.ts";
import { RequestRemoval, RequestRemovalLive } from "./Request/RequestRemoval.policy.ts";
import { Requests, RequestsLive } from "./Request/Requests.query.ts";
import { RequestTerm, RequestTermLive } from "./Request/RequestTerm.policy.ts";
import { Standing, StandingLive } from "./Standing.query.ts";

/**
 * What French law has Peal, as a host, keep so that whoever contributed
 * content can be identified (loi n° 2004-575, art. 6, V; décret
 * n° 2021-1362): the hold a closed account leaves, the journal of the
 * connections that change content, each ended at its term, and the record
 * of each answer to an authority's request. The one model whose data
 * outlives a person's erasure on purpose: its events, stores and keys are
 * its own, and only its deadlines end them.
 */
export class Legal extends Domain.Model(
  "Legal",
  {
    aggregates: [Hold, JournalDay, Request],
    policies: [
      HoldTerms,
      HoldPurge,
      JournalDayExpiry,
      JournalDayRemoval,
      RequestTerm,
      AnswerCount,
      RequestRemoval,
    ],
    projections: [HoldLedger, JournalPurge, RequestLedger],
    queries: [Connections, Requests, Answer, Standing, Held],
    rewrites: [DropHold, DropJournalDay, DropRequest],
  },
  {
    description:
      "What French law has a host keep to identify whoever contributed content: closed accounts' identification, the connections that change content, and the answers to authorities' requests.",
  },
) {}

/**
 * The policies, projections and queries. They require the `HoldIndex`, the
 * `Journal`, the `RequestIndex` and a `Domain.Vault` whose keys are kept
 * apart from the keys a person's erasure shreds.
 */
export const LegalHandlers = Layer.mergeAll(
  HoldTermsLive,
  HoldPurgeLive,
  HoldLedgerLive,
  JournalDayExpiryLive,
  JournalDayRemovalLive,
  JournalPurgeLive,
  RequestTermLive,
  AnswerCountLive,
  RequestRemovalLive,
  RequestLedgerLive,
  ConnectionsLive,
  RequestsLive,
  AnswerLive,
  StandingLive,
  HeldLive,
);
