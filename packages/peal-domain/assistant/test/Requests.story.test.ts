import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { ImpersonationRefused } from "../src/ImpersonationRefused.rejection.ts";
import { Allowance } from "../src/Request/Allowance.external.ts";
import { CloseRequest, RequestClosed } from "../src/Request/CloseRequest.command.ts";
import { DayCounted } from "../src/Request/DayCounted.event.ts";
import { SlotFreed } from "../src/Request/FreeSlot.command.ts";
import type { Lane } from "../src/Request/Limits.ts";
import {
  AssistantUnavailable,
  Busy,
  OpenRequest,
  OwnLimitReached,
  Outdated,
  ProviderChanged,
  QuotaReached,
  RequestExists,
  RequestOpened,
  UsageRefused,
} from "../src/Request/OpenRequest.command.ts";
import type { Regime, Source } from "../src/Request/Regime.ts";
import { Request } from "../src/Request/Request.aggregate.ts";
import { RequestId } from "../src/Request/Request.id.ts";
import { UnitsReturned } from "../src/Request/ReturnUnits.command.ts";
import { serverSlots, type SlotsId, workspaceSlots } from "../src/Request/Slots.id.ts";
import { SlotTaken } from "../src/Request/TakeSlot.command.ts";
import { Usage } from "../src/Request/Usage.view.ts";
import {
  alice,
  as,
  asStaffActingAsAlice,
  chosen,
  connected,
  daily,
  day,
  metered,
  morning,
  own,
  ownTerms,
  pool,
  server,
  setup,
  story,
  terms,
  today,
  ws,
} from "./fixtures.ts";

const r1 = RequestId.make("request-1");
const r2 = RequestId.make("request-2");
const request = Request.ref(r1);
const at = (iso: string) => DateTime.makeUnsafe(iso);
const resetsAt = at("2026-12-01T00:00:00Z");
const lease = at("2026-11-30T09:15:00Z");

const open = (use: "text" | "image" | "speech" = "text", requestId = r1) =>
  OpenRequest.make({ requestId, workspaceId: ws, poolId: pool, day: today, use });

const ownSource: Source = {
  _tag: "Workspace",
  provider: "openai",
  model: "model-1",
  address: "https://api.openai.com/v1",
  keyGeneration: 1,
};

const opened = (
  regime: Regime,
  over: Partial<{
    use: "text" | "image" | "speech";
    units: number;
    slots: ReadonlyArray<{ slotsId: SlotsId; lane: Lane }>;
    source: Source;
  }> = {},
) =>
  RequestOpened.make({
    workspaceId: ws,
    poolId: pool,
    day: today,
    use: over.use ?? "text",
    regime,
    units: over.units ?? 1,
    slots: over.slots ?? [],
    requestedBy: alice,
    source: over.source ?? { _tag: "Server" },
  });

const counted = (
  regime: Regime,
  units = 1,
  use: "text" | "image" | "speech" = "text",
  requestId = r1,
) => DayCounted.make({ workspaceId: ws, requestId, regime, use, units });

describe("the pool's day quota", () => {
  it.effect(
    "counts a request on the pool's day before the model is asked, and says the server answers",
    () =>
      story(
        Story.clock(morning),
        as(),
        daily(),
        Story.when(open()),
        Story.then(request, opened("daily")),
        Story.then(day, counted("daily")),
        Story.replied({ source: { _tag: "Server" }, regime: "daily" } as const),
        Story.view(Usage, day, { daily: { [ws]: 1 }, metered: {}, own: {} }),
      ),
  );

  it.effect("refuses a request past the day's limit, until midnight UTC", () =>
    story(
      Story.clock(morning),
      Story.given(day, counted("daily", 3, "text", r2)),
      as(),
      daily(3),
      Story.when(open()),
      Story.rejected(QuotaReached.make({ limit: 3, used: 3, resetsAt })),
    ),
  );

  it.effect(
    "an image costs five of the day and holds a slot on the server and in the workspace",
    () =>
      story(
        Story.clock(morning),
        as(),
        daily(100, 10),
        Story.when(open("image")),
        Story.then(
          request,
          opened("daily", {
            use: "image",
            units: 5,
            slots: [
              { slotsId: serverSlots, lane: "serverImage" },
              { slotsId: workspaceSlots(ws), lane: "serverImage" },
            ],
          }),
        ),
        Story.then(day, counted("daily", 5, "image")),
        Story.then(server, SlotTaken.make({ holder: r1, lane: "serverImage", until: lease })),
        Story.then(own, SlotTaken.make({ holder: r1, lane: "serverImage", until: lease })),
        Story.replied({ source: { _tag: "Server" }, regime: "daily" } as const),
      ),
  );

  it.effect("no image on a trial: its image limit is nothing", () =>
    story(
      Story.clock(morning),
      as(),
      daily(100, 0),
      Story.when(open("image")),
      Story.rejected(QuotaReached.make({ limit: 0, used: 0, resetsAt })),
    ),
  );

  it.effect(
    "gives units back only when the provider never ran the request, and frees its slots",
    () =>
      story(
        Story.clock(morning),
        Story.given(
          request,
          opened("daily", {
            use: "image",
            units: 5,
            slots: [{ slotsId: serverSlots, lane: "serverImage" }],
          }),
        ),
        Story.given(day, counted("daily", 5, "image")),
        Story.given(server, SlotTaken.make({ holder: r1, lane: "serverImage", until: lease })),
        Story.when(CloseRequest.make({ requestId: r1, outcome: "unreachable" })),
        Story.then(
          request,
          RequestClosed.make({ outcome: "unreachable", regime: "daily", settlement: "returned" }),
        ),
        Story.replied({ settlement: "returned" } as const),
        Story.then(server, SlotFreed.make({ holder: r1 })),
        Story.then(day, UnitsReturned.make({ workspaceId: ws, requestId: r1, units: 5 })),
        Story.view(Usage, day, { daily: { [ws]: 0 } }),
        // Closing it again changes nothing.
        Story.when(CloseRequest.make({ requestId: r1, outcome: "unreachable" })),
        Story.then(request),
        Story.replied({ settlement: null } as const),
      ),
  );

  it.effect("a timeout or an unusable answer counts", () =>
    story(
      Story.clock(morning),
      Story.given(request, opened("daily")),
      Story.given(day, counted("daily")),
      Story.when(CloseRequest.make({ requestId: r1, outcome: "failed" })),
      Story.then(
        request,
        RequestClosed.make({ outcome: "failed", regime: "daily", settlement: "kept" }),
      ),
      Story.replied({ settlement: "kept" } as const),
      Story.view(Usage, day, { daily: { [ws]: 1 } }),
    ),
  );

  it.effect("a request nobody closed expires after its lease, counts, and frees its slots", () =>
    story(
      Story.clock(morning),
      as(),
      daily(),
      Story.when(open("image")),
      Story.then(
        request,
        opened("daily", {
          use: "image",
          units: 5,
          slots: [
            { slotsId: serverSlots, lane: "serverImage" },
            { slotsId: workspaceSlots(ws), lane: "serverImage" },
          ],
        }),
      ),
      Story.then(day, counted("daily", 5, "image")),
      Story.then(server, SlotTaken.make({ holder: r1, lane: "serverImage", until: lease })),
      Story.then(own, SlotTaken.make({ holder: r1, lane: "serverImage", until: lease })),
      Story.replied({ source: { _tag: "Server" }, regime: "daily" } as const),
      Story.clock("2026-11-30T09:14:59Z"),
      Story.then(request),
      Story.clock("2026-11-30T09:15:00Z"),
      Story.then(
        request,
        RequestClosed.make({ outcome: "expired", regime: "daily", settlement: "kept" }),
      ),
      Story.then(server, SlotFreed.make({ holder: r1 })),
      Story.then(own, SlotFreed.make({ holder: r1 })),
    ),
  );

  it.effect("every slot of a lane taken in the workspace refuses the request", () =>
    story(
      Story.clock(morning),
      Story.given(own, SlotTaken.make({ holder: "a", lane: "serverImage", until: lease })),
      Story.given(own, SlotTaken.make({ holder: "b", lane: "serverImage", until: lease })),
      as(),
      daily(),
      Story.when(open("image")),
      Story.rejected(Busy.make({ lane: "serverImage" })),
    ),
  );

  it.effect("a request names today and the pool billing names, or asks again", () =>
    story(
      Story.clock(morning),
      as(),
      daily(),
      Story.when(
        OpenRequest.make({
          requestId: r1,
          workspaceId: ws,
          poolId: pool,
          day: CalendarDay.make("2026-11-29"),
          use: "text",
        }),
      ),
      Story.rejected(Outdated.make({ day: today, poolId: pool })),
    ),
  );

  it.effect(
    "opens a request once, needs assistant:use, and answers nothing where the server has no model",
    () =>
      story(
        Story.clock(morning),
        Story.given(request, opened("daily")),
        as(),
        daily(),
        Story.when(open()),
        Story.rejected(RequestExists.make()),
        as(["post:read"]),
        Story.when(open("text", r2)),
        Story.rejected(MissingPermission.make({ permission: "assistant:use" })),
        as(),
        terms({ _tag: "Off", poolId: pool }),
        Story.when(open("text", r2)),
        Story.rejected(AssistantUnavailable.make({ use: "text" })),
        daily(),
        Story.when(open("speech", r2)),
        Story.rejected(AssistantUnavailable.make({ use: "speech" })),
      ),
  );
});

describe("billing's monthly meter", () => {
  it.effect("opens a request the middleware claimed, and refuses one billing refused", () =>
    story(
      Story.clock(morning),
      as(),
      metered(false),
      Story.when(open()),
      Story.rejected(UsageRefused.make({ reason: "spendCapReached" })),
      metered(true),
      Story.when(open()),
      Story.then(request, opened("metered")),
      Story.then(day, counted("metered")),
      Story.replied({ source: { _tag: "Server" }, regime: "metered" } as const),
    ),
  );

  it.effect("gives the claim back when the provider never ran the request", () =>
    story(
      Story.clock(morning),
      Story.given(request, opened("metered")),
      Story.when(CloseRequest.make({ requestId: r1, outcome: "unreachable" })),
      Story.then(
        request,
        RequestClosed.make({ outcome: "unreachable", regime: "metered", settlement: "returned" }),
      ),
      Story.replied({ settlement: "returned" } as const),
      Story.call(Allowance.release, {
        claimId: "request:request-1",
        workspaceId: ws,
        meter: "assistantRequests",
        units: 1,
      }),
      Story.succeed(Allowance.release, {}),
    ),
  );

  it.effect("forgives a request that failed once the provider had it", () =>
    story(
      Story.clock(morning),
      Story.given(request, opened("metered", { use: "image" })),
      Story.when(CloseRequest.make({ requestId: r1, outcome: "failed" })),
      Story.then(
        request,
        RequestClosed.make({ outcome: "failed", regime: "metered", settlement: "forgiven" }),
      ),
      Story.replied({ settlement: "forgiven" } as const),
      Story.call(Allowance.forgive, {
        claimId: "request:request-1",
        workspaceId: ws,
        meter: "assistantImages",
        units: 1,
      }),
      Story.succeed(Allowance.forgive, {}),
    ),
  );
});

describe("the workspace's own provider", () => {
  it.effect(
    "answers a use it chose, counts on its own day, and reads nothing of Peal's quota",
    () =>
      story(
        Story.clock(morning),
        Story.given(setup, connected(), chosen("text")),
        as(),
        ownTerms,
        Story.when(open()),
        Story.then(
          request,
          opened("own", {
            source: ownSource,
            slots: [
              { slotsId: serverSlots, lane: "ownText" },
              { slotsId: workspaceSlots(ws), lane: "ownText" },
            ],
          }),
        ),
        Story.then(day, counted("own")),
        Story.then(server, SlotTaken.make({ holder: r1, lane: "ownText", until: lease })),
        Story.then(own, SlotTaken.make({ holder: r1, lane: "ownText", until: lease })),
        Story.replied({ source: ownSource, regime: "own" } as const),
        // Failing counts, and nothing is given back.
        Story.when(CloseRequest.make({ requestId: r1, outcome: "unreachable" })),
        Story.then(
          request,
          RequestClosed.make({ outcome: "unreachable", regime: "own", settlement: "kept" }),
        ),
        Story.replied({ settlement: "kept" } as const),
        Story.then(server, SlotFreed.make({ holder: r1 })),
        Story.then(own, SlotFreed.make({ holder: r1 })),
        Story.view(Usage, day, { daily: {}, own: { [ws]: 1 } }),
      ),
  );

  it.effect(
    "never falls back to the server's model: terms that say otherwise are asked again",
    () =>
      story(
        Story.clock(morning),
        Story.given(setup, connected(), chosen("text")),
        as(),
        daily(),
        Story.when(open()),
        Story.rejected(ProviderChanged.make()),
      ),
  );

  it.effect("stops at 500 texts a day, and refuses staff acting as a member", () =>
    story(
      Story.clock(morning),
      Story.given(setup, connected(), chosen("text")),
      Story.given(day, counted("own", 500, "text", r2)),
      asStaffActingAsAlice(),
      ownTerms,
      Story.when(open()),
      Story.rejected(ImpersonationRefused.make()),
      as(),
      Story.when(open()),
      Story.rejected(OwnLimitReached.make({ use: "text", limit: 500, resetsAt })),
    ),
  );

  it.effect("frees a slot once its holder closed, even when nobody freed it, at its time", () =>
    story(
      Story.clock(morning),
      Story.given(setup, connected(), chosen("image")),
      Story.given(
        own,
        SlotTaken.make({ holder: "a", lane: "ownImage", until: at("2026-11-30T09:01:00Z") }),
      ),
      Story.given(
        own,
        SlotTaken.make({ holder: "b", lane: "ownImage", until: at("2026-11-30T09:01:00Z") }),
      ),
      as(),
      ownTerms,
      Story.when(open("image")),
      Story.rejected(Busy.make({ lane: "ownImage" })),
      Story.clock("2026-11-30T09:01:00Z"),
      Story.when(open("image")),
      Story.then(
        request,
        opened("own", {
          use: "image",
          source: ownSource,
          slots: [
            { slotsId: serverSlots, lane: "ownImage" },
            { slotsId: workspaceSlots(ws), lane: "ownImage" },
          ],
        }),
      ),
      Story.then(day, counted("own", 1, "image")),
      Story.then(
        server,
        SlotTaken.make({ holder: r1, lane: "ownImage", until: at("2026-11-30T09:16:00Z") }),
      ),
      Story.then(
        own,
        SlotTaken.make({ holder: r1, lane: "ownImage", until: at("2026-11-30T09:16:00Z") }),
      ),
      Story.replied({ source: ownSource, regime: "own" } as const),
    ),
  );
});
