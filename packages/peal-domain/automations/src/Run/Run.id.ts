import * as Schema from "effect/Schema";

/** Branded identifier of one automation run (deterministic for event/schedule dedupe). */
export const RunId = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  Schema.brand("RunId"),
);
export type RunId = typeof RunId.Type;

/** Deterministic run id for an event trigger so redelivered events never double-fire. */
export const eventRunId = (automationId: string, eventId: string): RunId =>
  RunId.make(`evt:${automationId}:${eventId}`.slice(0, 200));

/** Deterministic run id for a scheduled check bucket + subject so duplicate ticks never double-fire. */
export const scheduleRunId = (automationId: string, bucket: string, subjectId: string): RunId =>
  RunId.make(`sch:${automationId}:${bucket}:${subjectId}`.slice(0, 200));
