import * as Schema from "effect/Schema";

/**
 * Where an account stands, as members see it:
 *
 * - `pending`: a sign-in reached it, and it waits for room in the plan;
 * - `active`: posts go out;
 * - `reconnectNeeded`: its token stopped working or ran out, and a member
 *   connects it again;
 * - `disabled`: turned off. Nothing goes out and nothing is read, but it is
 *   kept whole and still counts in the plan. `reconnectNeeded` says
 *   whether it will need a sign-in once turned back on.
 */
export const Status = Schema.Literals(["pending", "active", "reconnectNeeded", "disabled"]);
export type Status = typeof Status.Type;

/** What the commands that change an account answer: where it stands after them. */
export const Standing = {
  status: Status,
  reconnectNeeded: Schema.Boolean,
};

export const statusOf = (account: {
  readonly _tag: "Pending" | "Connected";
  readonly disabled: boolean;
  readonly reconnectNeeded: boolean;
}): Status =>
  account._tag === "Pending"
    ? "pending"
    : account.disabled
      ? "disabled"
      : account.reconnectNeeded
        ? "reconnectNeeded"
        : "active";
