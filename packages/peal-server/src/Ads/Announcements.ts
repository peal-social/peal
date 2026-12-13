import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Announcements, type Fact } from "peal-domain-ads/Announcements";
import { Kind } from "peal-domain-notifications/Notice/Kind";
import { UserId } from "peal-domain-shared/User.id";
import { type Issuing, issueNotice } from "../Notifications/Issue.ts";
import { publishEvent, type Publishing } from "../Webhooks/Publish.ts";

const decodeKind = Schema.decodeUnknownEffect(Kind);

/** Currencies without minor units (ISO 4217), whose amounts the email shows with no decimals. */
const wholeCurrencies: ReadonlySet<string> = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

type BoostChanged = Extract<Fact, { readonly _tag: "BoostChanged" }>;

/** The catalogue's type for each change: a boost that completed has ended. */
const typeOf = (change: BoostChanged["change"]) =>
  change === "completed" ? "boost.ended" : `boost.${change}`;

const noticedByChange: Readonly<
  Record<BoostChanged["change"], "started" | "unconfirmed" | "failed" | "ended" | null>
> = {
  started: "started",
  unconfirmed: "unconfirmed",
  failed: "failed",
  completed: "ended",
  // A member's own stop, pause or resume: the endpoints hear of it, no one is told twice.
  stopped: null,
  paused: null,
  resumed: null,
};

/** The notice's change, for those a person must hear of: a member's own stop is not told. */
const noticed = (change: BoostChanged["change"]) => noticedByChange[change];

/**
 * The ads' `Announcements`, over the webhooks' and notifications' internal
 * clients, each command under an id made from the fact's event:
 *
 * - `BoostChanged`: its `boost.*` webhook event (`webhook:<eventId>`), and,
 *   but for a stop a member asked for, the notice the owners and whoever
 *   asked for it read (`ads:boost:<eventId>`);
 * - `ReconnectNeeded`: the notice the person whose sign-in was refused
 *   reads (`ads:reconnect:<eventId>`).
 */
export const AnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const context = yield* Effect.context<Publishing | Issuing>();

    const announce = Effect.fn("Ads.announce")(function* (fact: Fact) {
      if (fact._tag === "ReconnectNeeded") {
        return yield* issueNotice({
          noticeId: `ads:reconnect:${fact.eventId}`,
          workspaceId: fact.workspaceId,
          kind: yield* decodeKind({
            _tag: "AdConnectionReconnectRequired",
            network: fact.network,
          }).pipe(Effect.orDie),
          audience: { author: fact.userId, followers: [], except: null, everyoneWhoMayAct: false },
        });
      }
      yield* publishEvent({
        eventId: fact.eventId,
        workspaceId: fact.workspaceId,
        occurredAt: fact.occurredAt,
        resourceId: fact.boostId,
        socialAccountIds: null,
        type: typeOf(fact.change),
        data: {
          postId: fact.postId,
          boostId: fact.boostId,
          adAccountId: fact.adAccountId,
          budget: fact.budget,
          committed: fact.committed,
          currency: fact.currency,
          endsAt: fact.endsAt,
          reason: fact.reason,
          state: fact.change,
        },
      });
      const change = noticed(fact.change);
      if (change === null) return;
      yield* issueNotice({
        noticeId: `ads:boost:${fact.eventId}`,
        workspaceId: fact.workspaceId,
        kind: yield* decodeKind({
          _tag: "AdBoostChanged",
          boostId: fact.boostId,
          postId: fact.postId,
          budget: { amount: fact.budget.amount, currency: fact.currency },
          budgetDigits: wholeCurrencies.has(fact.currency) ? 0 : 2,
          change,
          endsAt: fact.endsAt,
          reason: fact.reason,
        }).pipe(Effect.orDie),
        audience: {
          author: UserId.make(fact.requestedBy),
          followers: [],
          except: null,
          everyoneWhoMayAct: false,
        },
      });
    });
    return Announcements.of({ announce: (fact) => announce(fact).pipe(Effect.provide(context)) });
  }),
);
