import { Option } from "effect";

/** Whether the count read differs from the one shown, and how many arrived since. */
export interface UnreadChange {
  readonly changed: boolean;
  readonly arrived: number;
}

/**
 * What a new reading of the unread count changes: nothing while it is
 * unread or the same; the count that arrived when it grew from one shown,
 * none on the first reading (nothing arrived while the person watched).
 */
export const announcementOf = (
  shown: Option.Option<number>,
  read: Option.Option<number>
): UnreadChange => {
  if (Option.isNone(read) || Option.contains(shown, read.value)) {
    return { arrived: 0, changed: false };
  }

  return {
    arrived: Option.match(shown, {
      onNone: () => 0,
      onSome: (before) => Math.max(0, read.value - before),
    }),
    changed: true,
  };
};
