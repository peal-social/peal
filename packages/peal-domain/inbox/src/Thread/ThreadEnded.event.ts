import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * Why a thread is read no more: its window passed (`window`), the platform
 * no longer has the post (`missing`) or this server does not read the
 * platform (`unsupported`, never reopened when the operator turns it on:
 * only posts published afterwards are read), Peal deleted the post from
 * its platform (`removed`), or the social account left (`disconnected`). Persisted:
 * add, never rename.
 */
export const EndReason = Schema.Literals([
  "window",
  "missing",
  "unsupported",
  "removed",
  "disconnected",
]);
export type EndReason = typeof EndReason.Type;

/** A thread is read no more. It and its comments are kept 30 days more, then removed. */
export class ThreadEnded extends Domain.Event("ThreadEnded", { reason: EndReason }) {}
