import { Story } from "@alchemy.run/domain/Story";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { member } from "peal-domain-shared/Actor";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Assistant, AssistantHandlers } from "../src/Assistant.model.ts";
import { CurrentStanding } from "../src/Generation/CurrentStanding.context.ts";
import { Generators } from "../src/Generation/Generators.external.ts";
import { Notices } from "../src/Generation/Notices.external.ts";
import { ModelChosen } from "../src/Provider/ChooseModel.command.ts";
import { ProviderConnected } from "../src/Provider/ConnectProvider.command.ts";
import { Keys } from "../src/Provider/Keys.external.ts";
import { Setup } from "../src/Provider/Setup.aggregate.ts";
import { Allowance } from "../src/Request/Allowance.external.ts";
import { CurrentTerms, type Terms } from "../src/Request/CurrentTerms.context.ts";
import { Day } from "../src/Request/Day.aggregate.ts";
import { dayId } from "../src/Request/Day.id.ts";
import { Slots } from "../src/Request/Slots.aggregate.ts";
import { serverSlots, workspaceSlots } from "../src/Request/Slots.id.ts";

// Synthetic ids only.
export const ws = WorkspaceId.make("ws-1");
export const pool = ws;
export const alice = UserId.make("user-alice");
export const today = CalendarDay.make("2026-11-30");
export const morning = "2026-11-30T09:00:00Z";

export const setup = Setup.ref(ws);
export const day = Day.ref(dayId(pool, today));
export const server = Slots.ref(serverSlots);
export const own = Slots.ref(workspaceSlots(ws));

/** Every external system is faked: each story answers their calls. */
export const story = Story.make(Assistant, {
  layer: AssistantHandlers,
  stub: [Keys, Allowance, Generators, Notices],
});

/** A query's or view's `DateTime.now` reads Effect's Clock: set it with the story's. */
export const onDay =
  (time: string) =>
  <A, E, R>(run: Effect.Effect<A, E, R>) =>
    TestClock.setTime(Date.parse(time)).pipe(Effect.andThen(run));

export const user = ["assistant:use", "media:upload"];
export const manager = ["assistant:use", "assistant:configure", "media:upload"];

/** Alice, a member of the workspace, in her own session. */
export const as = (permissions: ReadonlyArray<string> = user) =>
  Story.provide(
    CurrentActor,
    member(ws, permissions, alice, { _tag: "Session", secondFactor: false }),
  );

/** Staff acting as Alice. */
export const asStaffActingAsAlice = (permissions: ReadonlyArray<string> = manager) =>
  Story.provide(
    CurrentActor,
    member(ws, permissions, alice, {
      _tag: "Session",
      secondFactor: true,
      impersonatedBy: UserId.make("staff-1"),
    }),
  );

export const terms = (value: Terms) => Story.provide(CurrentTerms, value);
export const daily = (limit: number | null = 100, imageLimit: number | null = 100) =>
  terms({ _tag: "Daily", poolId: pool, limit, imageLimit, imageCost: 5 });
export const metered = (granted = true) =>
  terms({
    _tag: "Metered",
    poolId: pool,
    claim: granted
      ? { _tag: "Granted", fresh: true }
      : { _tag: "Refused", reason: "spendCapReached" },
  });
export const ownTerms = terms({ _tag: "Own", poolId: pool });

export const standing = (billed: boolean, paymentMethod: boolean) =>
  Story.provide(CurrentStanding, { billed, paymentMethod });

export const connected = (
  provider: ProviderConnected["provider"] = "openai",
  address = "https://api.openai.com/v1",
) => ProviderConnected.make({ provider, address, keyGeneration: 1 });

export const chosen = (
  use: ModelChosen["use"],
  provider: ModelChosen["provider"] = "openai",
  model = "model-1",
) => ModelChosen.make({ use, provider, model });
