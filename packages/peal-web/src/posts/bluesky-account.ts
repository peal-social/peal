import { Option } from "effect";

import type { OptionValues } from "./target-options.ts";
import type { FieldLimits } from "./tiktok-account.ts";

// Bluesky's gates (who may reply, quotes) are records Peal writes with the
// post, which need scopes a channel connected before Peal asked for them
// lacks. The channel's scopes, which the social accounts model keeps
// (`Details`), say which: there the composer offers neither gate and says
// reconnecting the channel grants them, as the platform would refuse them.

const reconnect = "bluesky.gatesNeedReconnect";

// The gates who may reply sets: everyone needs no record.
const replyGates = ["nobody", "limited"] as const;

// Each gate option, and the collection of the record it writes.
const gateCollections = {
  disableQuotes: "app.bsky.feed.postgate",
  replies: "app.bsky.feed.threadgate",
} as const;

type GateField = keyof typeof gateCollections;

const gateFields: readonly GateField[] = ["disableQuotes", "replies"];

// The scope of sessions from before granular permissions, which allows
// every write.
const genericScope = "transition:generic";

const repoScope = /^repo(?::(?<positional>[^?]+))?(?:\?(?<query>.*))?$/u;

const decodeComponent = Option.liftThrowable(decodeURIComponent);

// Whether one scope lets the account's repository take a new record of
// `collection`, by the atproto permission spec: a `repo` scope names its
// collections positionally or as `collection` parameters (`*` for all),
// and its actions (all when it names none).
const createsIn = (scope: string, collection: string): boolean => {
  if (scope === genericScope) {
    return true;
  }

  const groups = repoScope.exec(scope)?.groups;

  if (groups === undefined) {
    return false;
  }

  const { positional } = groups;

  const positioned: Option.Option<readonly string[]> =
    positional === undefined
      ? Option.some([])
      : decodeComponent(positional).pipe(Option.map((name) => [name]));

  if (Option.isNone(positioned)) {
    return false;
  }

  const query = new URLSearchParams(groups["query"] ?? "");

  const collections = new Set([
    ...positioned.value,
    ...query.getAll("collection"),
  ]);

  const actions = query.getAll("action");

  return (
    (collections.has(collection) || collections.has("*")) &&
    (actions.length === 0 || actions.includes("create"))
  );
};

/**
 * The gates a Bluesky channel with these scopes must be reconnected to
 * set: those whose record no scope lets Peal create.
 */
export const gatesNeedingReconnect = (
  scopes: readonly string[]
): readonly GateField[] =>
  gateFields.filter(
    (field) => !scopes.some((scope) => createsIn(scope, gateCollections[field]))
  );

/**
 * How Bluesky's fields show on a channel whose account must be
 * reconnected to set the options `needing` names (the platform's
 * `OptionNeedsReconnect` restrictions, else `gatesNeedingReconnect` of its
 * scopes): a gate the channel cannot set is closed, with the line saying
 * to reconnect it, unless the post holds it already, which stays to be
 * seen and taken off. Nothing is closed while that is unknown: the
 * platform checks it.
 */
export const blueskyLimits = (
  needing: Option.Option<readonly string[]>,
  values: OptionValues
): ReadonlyMap<string, FieldLimits> => {
  const needed = new Set<string>(
    Option.getOrElse(needing, (): readonly string[] => [])
  );

  const limits = new Map<string, FieldLimits>();

  if (needed.has("replies")) {
    limits.set("replies", {
      closedChoices: new Map(
        replyGates.flatMap((gate) =>
          values["replies"] === gate ? [] : [[gate, reconnect] as const]
        )
      ),
    });
  }

  if (needed.has("disableQuotes")) {
    limits.set(
      "disableQuotes",
      values["disableQuotes"] === true
        ? { note: reconnect }
        : { locked: reconnect }
    );
  }

  return limits;
};
