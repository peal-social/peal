import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { RunErased, RunFinished } from "./FinishRun.command.ts";
import { Run } from "./Run.aggregate.ts";
import { isTerminalRunStatus, RunStore } from "./RunStore.ts";
import { RunStarted } from "./StartRun.command.ts";

/** Projection mirroring `Run` aggregate events into `RunStore`. */
export class RunLedger extends Domain.Projection(
  "RunLedger",
  {
    from: [Run],
    key: Run,
    on: [RunStarted, RunFinished, RunErased],
  },
  {
    description: "Maintains the queryable index of automation runs and executed step actions.",
  },
) {}

/** Idempotent projection handler for `RunLedger`. */
export const RunLedgerLive = RunLedger.toLayer(
  Effect.gen(function* () {
    const store = yield* RunStore;

    return Effect.fn(function* (batch) {
      for (const { key, event, envelope } of batch) {
        switch (event._tag) {
          case "RunStarted":
            yield* store.insertRunIfAbsent({
              runId: key.id,
              workspaceId: event.workspaceId,
              automationId: event.automationId,
              kind: event.kind,
              triggerType: event.triggerType,
              eventId: event.eventId,
              subjectId: event.subjectId,
              status: "running",
              metered: event.metered,
              steps: [],
              errorCode: null,
              startedAt: envelope.at,
              finishedAt: null,
            });
            break;
          case "RunFinished": {
            const existing = yield* store.getRun(key.id);
            if (existing !== null) {
              if (!isTerminalRunStatus(existing.status)) {
                yield* store.putRun({
                  ...existing,
                  status: event.status,
                  steps: event.steps,
                  errorCode: event.errorCode,
                  finishedAt: event.status === "waiting_approval" ? null : envelope.at,
                });
              }
              for (const step of event.steps) {
                yield* store.recordAction({
                  actionId: step.actionId ?? `${key.id}:step:${step.stepIndex}`,
                  workspaceId: existing.workspaceId,
                  automationId: existing.automationId,
                  runId: key.id,
                  stepType: step.stepType,
                  subjectId: existing.subjectId,
                  status: step.status,
                  errorCode: step.errorCode,
                  executedAt: envelope.at,
                });
              }
            }
            break;
          }
          case "RunErased":
            break;
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
