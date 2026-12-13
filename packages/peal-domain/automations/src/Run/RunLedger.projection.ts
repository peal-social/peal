import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
        yield* Match.valueTags(event, {
          RunStarted: (e) =>
            store.insertRunIfAbsent({
              runId: key.id,
              workspaceId: e.workspaceId,
              automationId: e.automationId,
              kind: e.kind,
              triggerType: e.triggerType,
              eventId: e.eventId,
              subjectId: e.subjectId,
              status: "running",
              metered: e.metered,
              steps: [],
              errorCode: null,
              startedAt: envelope.at,
              finishedAt: null,
            }),
          RunFinished: (e) =>
            store.getRun(key.id).pipe(
              Effect.flatMap((existing) => {
                if (existing === null) return Effect.void;
                const updateRun = isTerminalRunStatus(existing.status)
                  ? Effect.void
                  : store.putRun({
                      ...existing,
                      status: e.status,
                      steps: e.steps,
                      errorCode: e.errorCode,
                      finishedAt: e.status === "waiting_approval" ? null : envelope.at,
                    });
                return updateRun.pipe(
                  Effect.andThen(
                    Effect.forEach(
                      e.steps,
                      (step) =>
                        store.recordAction({
                          actionId: step.actionId ?? `${key.id}:step:${step.stepIndex}`,
                          workspaceId: existing.workspaceId,
                          automationId: existing.automationId,
                          runId: key.id,
                          stepType: step.stepType,
                          subjectId: existing.subjectId,
                          status: step.status,
                          errorCode: step.errorCode,
                          executedAt: envelope.at,
                        }),
                      { concurrency: 1, discard: true },
                    ),
                  ),
                );
              }),
            ),
          RunErased: () => Effect.void,
        });
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
