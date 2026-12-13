import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { calendarDayOf, instantOf } from "peal-domain-shared/CalendarDay";
import { memberWith } from "peal-domain-shared/Permission";
import { memberThemself } from "../Actors.ts";
import { uploadMedia, useAssistant } from "../Permissions.ts";
import { Setup } from "../Provider/Setup.aggregate.ts";
import { choiceOf } from "../Provider/SetupState.ts";
import { kindOf, perDay, problemOf, useOf } from "./Brief.ts";
import { CurrentStanding } from "./CurrentStanding.context.ts";
import { Generation } from "./Generation.aggregate.ts";
import {
  BriefRejected,
  GenerationAdmitted,
  GenerationBusy,
  GenerationExists,
  GenerationRequested,
  GenerationsExhausted,
  GenerationUnavailable,
  PaymentMethodRequired,
  RequestGeneration,
} from "./RequestGeneration.command.ts";
import { Studio } from "./Studio.aggregate.ts";

/**
 * Admit a generation across the generation, its workspace's studio and its
 * setup, at once: a member who may use the assistant and keep files, not
 * staff acting as them (it spends at the workspace's provider); a brief
 * that holds; the workspace's own provider chosen for the use; a payment
 * method for a slideshow where the server bills; none of its kind on its
 * way; fewer than 20 of its kind today.
 */
export class Admission extends Domain.Decision(RequestGeneration, {
  reads: { generation: Generation, studio: Studio, setup: Setup },
  keyOf: (cmd) => ({
    generation: cmd.generationId,
    studio: cmd.workspaceId,
    setup: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ generation, studio, setup }, cmd, { now }) {
    const actor = yield* memberThemself(useAssistant, cmd.workspaceId);
    yield* memberWith(uploadMedia, cmd.workspaceId);
    const standing = yield* CurrentStanding;
    if (generation.state._tag !== "Unrequested") return yield* GenerationExists.make();
    const problem = problemOf(cmd.brief);
    if (problem !== undefined) return yield* BriefRejected.make({ problem });
    const kind = kindOf(cmd.brief);
    const use = useOf(kind);
    if (choiceOf(setup.state, use) === undefined) return yield* GenerationUnavailable.make({ use });
    if (kind === "slideshow" && standing.billed && !standing.paymentMethod)
      return yield* PaymentMethodRequired.make();
    const busy = studio.state[kind];
    if (busy !== null) return yield* GenerationBusy.make({ generationId: busy });
    const day = calendarDayOf(now);
    const asked = studio.state.day === day ? studio.state.asked[kind] : 0;
    if (asked >= perDay) {
      return yield* GenerationsExhausted.make({
        limit: perDay,
        resetsAt: DateTime.add(instantOf(day), { days: 1 }),
      });
    }

    return [
      generation.record(
        GenerationRequested.make({
          workspaceId: cmd.workspaceId,
          requestedBy: actor.userId,
          brief: cmd.brief,
        }),
      ),
      studio.record(GenerationAdmitted.make({ generationId: cmd.generationId, kind, day })),
    ];
  }),
  reply: () => ({
    status: "queued" as const,
  }),
}) {}
