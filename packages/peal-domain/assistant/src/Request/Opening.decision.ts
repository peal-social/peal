import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { calendarDayOf, instantOf } from "peal-domain-shared/CalendarDay";
import { memberWith } from "peal-domain-shared/Permission";
import { impersonated } from "../Actors.ts";
import { ImpersonationRefused } from "../ImpersonationRefused.rejection.ts";
import { useAssistant } from "../Permissions.ts";
import type { Use } from "../Provider/Catalogue.ts";
import { Setup } from "../Provider/Setup.aggregate.ts";
import { choiceOf, connectionOf } from "../Provider/SetupState.ts";
import { CurrentTerms } from "./CurrentTerms.context.ts";
import { Day, dailyUsed, ownUsed } from "./Day.aggregate.ts";
import { dayId } from "./Day.id.ts";
import { DayCounted } from "./DayCounted.event.ts";
import { laneOf, ownPerDay, requestLease, serverUses } from "./Limits.ts";
import {
  AssistantUnavailable,
  Busy,
  OpenRequest,
  Outdated,
  OwnLimitReached,
  ProviderChanged,
  QuotaReached,
  RequestExists,
  RequestOpened,
  UsageRefused,
} from "./OpenRequest.command.ts";
import type { Regime, Source } from "./Regime.ts";
import { Request } from "./Request.aggregate.ts";
import { freeIn, Slots } from "./Slots.aggregate.ts";
import { serverSlots, workspaceSlots } from "./Slots.id.ts";
import { SlotTaken } from "./TakeSlot.command.ts";

/**
 * Open a request, choosing its regime per request, and count it before any
 * model is asked:
 *
 * 1. The workspace chose its own provider for the use: its own day counts
 *    it (500 texts, 50 images, voice-overs or transcripts a day), whatever
 *    it ends with, with a slot of its own lane; Peal's quota is never read.
 *    Staff acting as the member may not spend there.
 * 2. Else the server's model, under the terms the middleware read: billing's
 *    monthly meter, already claimed (`Metered`), or the pool's UTC day
 *    (`Daily`), counted here, so the pool's requests take turns and none
 *    passes the day's limit. An image costs `imageCost` of the day and takes
 *    a slot of the server's image lane.
 *
 * It reads the request, the pool's day, the server's and the workspace's
 * slots, and the workspace's setup, and records on them together.
 */
export class Opening extends Domain.Decision(OpenRequest, {
  reads: { request: Request, day: Day, server: Slots, workspace: Slots, setup: Setup },
  keyOf: (cmd) => ({
    request: cmd.requestId,
    day: dayId(cmd.poolId, cmd.day),
    server: serverSlots,
    workspace: workspaceSlots(cmd.workspaceId),
    setup: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ request, day, server, workspace, setup }, cmd, { now }) {
    const slots = [server, workspace];
    const actor = yield* memberWith(useAssistant, cmd.workspaceId);
    const terms = yield* CurrentTerms;
    if (request.state._tag !== "Unopened") return yield* RequestExists.make();
    const today = calendarDayOf(now);
    if (cmd.day !== today || cmd.poolId !== terms.poolId) {
      return yield* Outdated.make({ day: today, poolId: terms.poolId });
    }
    const resetsAt = DateTime.add(instantOf(today), { days: 1 });
    const choice = choiceOf(setup.state, cmd.use);
    const connection =
      choice === undefined ? undefined : connectionOf(setup.state, choice.provider);
    const own = choice !== undefined && connection !== undefined;
    if (own !== (terms._tag === "Own")) return yield* ProviderChanged.make();
    if (own && actor._tag === "Member" && impersonated(actor))
      return yield* ImpersonationRefused.make();

    const lane = laneOf(cmd.use, own);
    if (lane !== undefined) {
      const full = slots.find((instance) => !freeIn(instance.id, instance.state, lane, now));
      if (full !== undefined) return yield* Busy.make({ lane });
    }

    let regime: Regime;
    let units = 1;
    let source: Source = { _tag: "Server" };
    if (own) {
      regime = "own";
      source = {
        _tag: "Workspace",
        provider: choice.provider,
        model: choice.model,
        address: connection.address,
        keyGeneration: connection.keyGeneration,
      };
      const limit: number | undefined = ownPerDay[cmd.use as Use];
      if (limit === undefined) return yield* AssistantUnavailable.make({ use: cmd.use });
      if (ownUsed(day.state, cmd.workspaceId, cmd.use) >= limit) {
        return yield* OwnLimitReached.make({ use: cmd.use, limit, resetsAt });
      }
    } else if (terms._tag === "Off" || terms._tag === "Own" || !serverUses.includes(cmd.use)) {
      return yield* AssistantUnavailable.make({ use: cmd.use });
    } else if (terms._tag === "Metered") {
      if (terms.claim._tag === "Refused")
        return yield* UsageRefused.make({ reason: terms.claim.reason });
      regime = "metered";
    } else {
      regime = "daily";
      const image = cmd.use === "image";
      units = image ? terms.imageCost : 1;
      const limit = image ? terms.imageLimit : terms.limit;
      const used = dailyUsed(day.state);
      if (limit !== null && used + units > limit)
        return yield* QuotaReached.make({ limit, used, resetsAt });
    }

    const until = DateTime.addDuration(now, requestLease);
    const held = lane === undefined ? [] : slots.map((instance) => ({ instance, lane }));
    return [
      request.record(
        RequestOpened.make({
          workspaceId: cmd.workspaceId,
          poolId: cmd.poolId,
          day: cmd.day,
          use: cmd.use,
          regime,
          units,
          slots: held.map(({ instance, lane }) => ({ slotsId: instance.id, lane })),
          requestedBy: actor.userId,
          source,
        }),
      ),
      day.record(
        DayCounted.make({
          workspaceId: cmd.workspaceId,
          requestId: cmd.requestId,
          regime,
          use: cmd.use,
          units,
        }),
      ),
      ...held.map(({ instance, lane }) =>
        instance.record(SlotTaken.make({ holder: cmd.requestId, lane, until })),
      ),
    ];
  }),
  reply: (_, events) => {
    const opened = events.find((event) => event._tag === "RequestOpened");
    return opened?._tag === "RequestOpened"
      ? { source: opened.source, regime: opened.regime }
      : { source: { _tag: "Server" as const }, regime: "daily" as const };
  },
}) {}
