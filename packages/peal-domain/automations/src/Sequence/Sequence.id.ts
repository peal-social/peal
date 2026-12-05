import * as Schema from "effect/Schema";

/** Branded identifier of a drip sequence (`seq_<id>`). */
export const SequenceId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)).pipe(
  Schema.brand("SequenceId"),
);
export type SequenceId = typeof SequenceId.Type;

/** Branded identifier of a contact enrollment in a sequence. */
export const EnrollmentId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(240),
).pipe(Schema.brand("EnrollmentId"));
export type EnrollmentId = typeof EnrollmentId.Type;

/** Deterministic enrollment id per `(sequenceId, contactId)` preventing double-enrollment. */
export const enrollmentIdOf = (sequenceId: SequenceId, contactId: string): EnrollmentId =>
  EnrollmentId.make(`enr:${sequenceId}:${contactId}`);
