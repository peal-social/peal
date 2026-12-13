import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Announcements } from "peal-domain-billing/Announcements";
import { Kind } from "peal-domain-notifications/Notice/Kind";
import { type Issuing, issueNotice } from "../Notifications/Issue.ts";

const decodeKind = Schema.decodeUnknownEffect(Kind);

/**
 * Billing's `Announcements`, over the notifications' internal client: an
 * allowance reached and a spend cap used are each a notice the members who
 * manage billing read, in each workspace the customer pays for
 * (`billing:<fact>:<eventId>:<workspaceId>`).
 */
export const AnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const context = yield* Effect.context<Issuing>();

    return Announcements.of({
      announce: (fact) =>
        Effect.gen(function* () {
          const kindInput = () => {
            if (fact._tag === "AllowanceReached") {
              return {
                _tag: fact._tag,
                meter: fact.meter,
                allowed: fact.allowed,
                resetsAt: fact.resetsAt,
              };
            }
            if (fact._tag === "SpendCapUsed") {
              return {
                _tag: fact._tag,
                group: fact.group,
                cap: fact.cap,
                percent: fact.percent,
                resetsAt: fact.resetsAt,
              };
            }
            if (fact._tag === "SubscriptionCancelled") {
              return { _tag: fact._tag, plan: fact.plan, endsAt: fact.endsAt };
            }
            return {
              _tag: fact._tag,
              plan: fact.plan,
              refunded: fact.refunded,
              withdrawnAt: fact.withdrawnAt,
            };
          };
          const kind = yield* decodeKind(kindInput()).pipe(Effect.orDie);
          yield* issueNotice({
            noticeId: `billing:${fact._tag}:${fact.eventId}:${fact.workspaceId}`,
            workspaceId: fact.workspaceId,
            kind,
          });
        }).pipe(Effect.provide(context)),
    });
  }),
);
