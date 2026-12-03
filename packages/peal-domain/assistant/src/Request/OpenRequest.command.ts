import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ImpersonationRefused } from "../ImpersonationRefused.rejection.ts";
import { Use } from "../Provider/Catalogue.ts";
import { RefusalReason } from "./CurrentTerms.context.ts";
import { PoolId } from "./Day.id.ts";
import { DayCounted } from "./DayCounted.event.ts";
import { Lane } from "./Limits.ts";
import { Regime, Source } from "./Regime.ts";
import { RequestId } from "./Request.id.ts";
import { SlotsId } from "./Slots.id.ts";
import { SlotTaken } from "./TakeSlot.command.ts";
import { Terms } from "./Terms.middleware.ts";

/** A request with this id was opened already. */
export class RequestExists extends Domain.Rejection(
  "RequestExists",
  {},
  { httpApiStatus: 409, description: "A request with this id was opened already." },
) {}

/** The day or the pool the request named is not today's, or no longer the workspace's: ask again with these. */
export class Outdated extends Domain.Rejection(
  "Outdated",
  { day: CalendarDay, poolId: PoolId },
  { httpApiStatus: 409, description: "Ask again for today, in the pool named." },
) {}

/** The workspace's own provider was chosen or removed while the request arrived: ask again. */
export class ProviderChanged extends Domain.Rejection(
  "ProviderChanged",
  {},
  { httpApiStatus: 409, description: "The workspace's provider for this use changed. Ask again." },
) {}

/** No model answers this use: the server has none, and the workspace chose none of its own. */
export class AssistantUnavailable extends Domain.Rejection(
  "AssistantUnavailable",
  { use: Use },
  {
    httpApiStatus: 503,
    description: "No model answers this use on this server. A workspace may connect its own.",
  },
) {}

/** The pool's day quota is used up until `resetsAt`. */
export class QuotaReached extends Domain.Rejection(
  "QuotaReached",
  { limit: Schema.Int, used: Schema.Int, resetsAt: Schema.DateTimeUtc },
  { httpApiStatus: 429, description: "Today's assistant requests are used up." },
) {}

/** The workspace asked its own provider for this use as often as a day allows. */
export class OwnLimitReached extends Domain.Rejection(
  "OwnLimitReached",
  { use: Use, limit: Schema.Int, resetsAt: Schema.DateTimeUtc },
  {
    httpApiStatus: 429,
    description: "The workspace's own provider was asked as often as a day allows for this use.",
  },
) {}

/** Billing refused the month's meter, for this reason. */
export class UsageRefused extends Domain.Rejection(
  "UsageRefused",
  { reason: RefusalReason },
  { httpApiStatus: 402, description: "Billing allows no more assistant requests this month." },
) {}

/** Every slot of the lane is taken, in the workspace or on the server. Try again in a moment. */
export class Busy extends Domain.Rejection(
  "Busy",
  { lane: Lane },
  {
    httpApiStatus: 429,
    description: "Too many requests of this kind are on their way. Try again in a moment.",
  },
) {}

/** A slot a request holds while its provider works. */
export const HeldSlot = Schema.Struct({ slotsId: SlotsId, lane: Lane });

/** What a request holds once opened. */
export const opened = {
  workspaceId: WorkspaceId,
  poolId: PoolId,
  day: CalendarDay,
  use: Use,
  regime: Regime,
  units: Schema.Int,
  slots: Schema.Array(HeldSlot),
  requestedBy: UserId,
  source: Source,
};

/** A request was opened: who answers it, under which regime, what it counted and the slots it holds. */
export class RequestOpened extends Domain.Event("RequestOpened", opened) {}

/**
 * Open a request before a model is asked anything: the server's suggestion,
 * image and audio routes and the agent's model send it for every request,
 * then ask the source it replies, then `CloseRequest`. The regime is chosen
 * here, per request (see `Opening`), and whatever it counts is counted
 * before the provider is asked. Internal: the server sends it in process,
 * as the member, with what its `Terms` middleware found.
 */
export class OpenRequest extends Domain.Command(
  "OpenRequest",
  {
    middleware: [Session, Terms],
    input: {
      requestId: RequestId,
      workspaceId: WorkspaceId,
      poolId: PoolId,
      day: CalendarDay,
      use: Use,
    },
    events: [RequestOpened, DayCounted, SlotTaken],
    rejects: [
      MissingPermission,
      ImpersonationRefused,
      RequestExists,
      Outdated,
      ProviderChanged,
      AssistantUnavailable,
      QuotaReached,
      OwnLimitReached,
      UsageRefused,
      Busy,
    ],
    reply: { source: Source, regime: Regime },
  },
  {
    description:
      "Counts a request to a model before it is made, under the regime it falls in, and says which model answers it. Needs assistant:use.",
  },
) {}
