import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import { Members } from "peal-domain-inbox/Automation/Members";
import { Allowance, LimitReached } from "peal-domain-inbox/Comment/Allowance.external";
import { grants } from "peal-domain-inbox/Grants";
import { replyInInbox } from "peal-domain-inbox/Permissions";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";

/**
 * The inbox's `Allowance`, over billing's `outboundMessages` meter: one unit
 * a reply, a private reply or a direct message, in the UTC month it was
 * written, to the customer that pays for the workspace. The command id is
 * the claim's own (`reply:<id>`, `message:<id>`), so a claim asked again
 * counts once, and its return is `<claim>:return`. A full month is
 * `LimitReached`. A release first sends the claim again under its id, so
 * it gives back only what that claim counted, whether its run claimed
 * already, died after, or claims later (billing gives back a unit of the
 * month whatever claimed it). Billing's commands carry no session: the port acts as the
 * system.
 */
export const InboxAllowanceLive = Allowance.toLayer(
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const context = yield* Effect.context<PayerClients>();

    const book = (workspaceId: WorkspaceId, at: DateTime.Utc) =>
      Effect.map(payerOf(workspaceId), (customerId) => ({
        workspaceId,
        customerId,
        month: CalendarMonth.make(DateTime.formatIsoDateUtc(at).slice(0, 7)),
        meter: "outboundMessages" as const,
        units: 1,
      }));
    return {
      claim: ({ claimId, workspaceId, at }) =>
        Effect.gen(function* () {
          const usage = yield* book(workspaceId, at);
          yield* billing.ClaimUsage(usage, { commandId: claimId }).pipe(
            Effect.asVoid,
            // Billing's own refusal of the month; anything else is billing failing, a defect.
            Effect.catch((error) =>
              error._tag === "LimitReached"
                ? Effect.fail(LimitReached.make({ reason: "monthFull" }))
                : Effect.die(error),
            ),
          );

          return {};
        }).pipe(Effect.provide(context)),
      release: ({ claimId, workspaceId, at }) =>
        Effect.gen(function* () {
          const usage = yield* book(workspaceId, at);
          // The claim, sent again under its own id: billing answers a counted one from its receipt and counts
          // nothing more; one never counted is counted now, so the return below always gives back what this
          // claim counted, once, and a run that claims later gets the receipt. Refused, nothing was counted.
          const counted = yield* billing.ClaimUsage(usage, { commandId: claimId }).pipe(
            Effect.as(true),
            Effect.catchTags({
              LimitReached: () => Effect.succeed(false),
              NotCurrentPeriod: () => Effect.succeed(false),
              NotBilledTo: () => Effect.succeed(false),
            }),
            Effect.orDie,
          );
          if (counted)
            yield* billing
              .ReturnUsage(usage, { commandId: `${claimId}:return` })
              .pipe(Effect.orDie);

          return {};
        }).pipe(Effect.provide(context)),
    };
  }),
);

const mayReplyAs = new Set(
  Object.entries(grants)
    .filter(([, permissions]) => permissions?.includes(replyInInbox) === true)
    .map(([role]) => role),
);

/**
 * The inbox's `Members`, over the access model's `Standing`: whether a
 * member's role still holds `inbox:reply`, by the inbox's own grants, read
 * fresh each time. Gone from the workspace, they may not.
 */
export const InboxMembersLive = Layer.effect(
  Members,
  Effect.gen(function* () {
    const access = yield* AccessInternalApi.Client;

    return Members.of({
      mayReply: (workspaceId, userId) =>
        access.Standing.get(workspaceId, { atLeast: [] }).pipe(
          Effect.orDie,
          Effect.map((standing) => {
            const role = standing?.members[userId];
            return role !== undefined && mayReplyAs.has(role);
          }),
        ),
    });
  }),
);
