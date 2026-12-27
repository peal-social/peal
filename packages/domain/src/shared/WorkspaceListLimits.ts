import * as Domain from "@alchemy.run/domain";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

/**
 * How many of each a workspace can have open. A view keeps its whole list in one stored value,
 * which every read loads and every event writes again, so none of them may grow for ever.
 */
export const maxAdAccounts = 100;
export const maxOpenAdProposals = 100;
export const maxApiKeys = 500;
export const maxOpenConnectLinks = 500;
export const maxOpenInvitations = 500;
export const maxOpenReviewBatches = 200;
export const maxWebhookEndpoints = 100;

/** The workspace has as many of these open as it can. */
export class WorkspaceListFull extends Domain.Rejection(
  "WorkspaceListFull",
  { reason: Schema.String },
  { httpApiStatus: 409 },
) {}

/** Leaves out the oldest entries that are over, until `list` holds `max` or none of them is left. */
export const withoutOldest = <Entry>(
  list: Readonly<Record<string, Entry>>,
  max: number,
  isOver: (entry: Entry, id: string) => boolean,
): Readonly<Record<string, Entry>> => {
  const excess = Record.size(list) - max;
  if (excess <= 0) {
    return list;
  }

  const over = pipe(
    Object.entries(list),
    Array.filter(([id, entry]) => isOver(entry, id)),
    Array.map(([id]) => id),
  );
  const leaving = new Set(over.slice(0, excess));

  return Record.filter(list, (_, id) => !leaving.has(id));
};
