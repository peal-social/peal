import type * as Domain from "@alchemy.run/domain";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { Allowance, LimitReached } from "peal-domain-inbox/Comment/Allowance.external";
import { Members } from "peal-domain-inbox/Automation/Members";
import { grants } from "peal-domain-inbox/Grants";
import { replyInInbox } from "peal-domain-inbox/Permissions";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { payerOf } from "../Billing/Payers.ts";

/**
 * The inbox's `Allowance`, over billing's `outboundMessages` meter: one unit
 * a reply, a private reply or a direct message, in the UTC month it was
 * written, to the customer that pays for the workspace. The command id is
 * the claim's own (`reply:<id>`, `message:<id>`), so a claim asked again
 * counts once, and its return is `<claim>:return`. A full month is
 * `LimitReached`. Billing's commands carry no session: the port acts as the
 * system.
 */
export const InboxAllowanceLive = Allowance.toLayer(
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const context = yield* Effect.context<Domain.Api.ClientKey<"billing-internal">>();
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
          yield* billing.ClaimUsage(yield* book(workspaceId, at), { commandId: claimId }).pipe(
            Effect.asVoid,
            // Billing's own refusal of the month; anything else is billing failing, a defect.
            Effect.catch((error) =>
              error._tag === "LimitReached" ? Effect.fail(new LimitReached({ reason: "monthFull" })) : Effect.die(error),
            ),
          );
          return {};
        }).pipe(Effect.provide(context)),
      release: ({ claimId, workspaceId, at }) =>
        Effect.gen(function* () {
          yield* billing.ReturnUsage(yield* book(workspaceId, at), { commandId: `${claimId}:return` }).pipe(Effect.orDie);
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
