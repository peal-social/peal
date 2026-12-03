import * as Schema from "effect/Schema";

/** The longest reason staff may give. */
export const maxStaffReasonLength = 500;

/**
 * Why staff act, in their words: given with every staff command, carried
 * on the event it records and kept in the staff's audit log. Some text,
 * without the spaces around it, at most {@link maxStaffReasonLength}
 * characters.
 */
export const StaffReason = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(maxStaffReasonLength),
);
export type StaffReason = typeof StaffReason.Type;
