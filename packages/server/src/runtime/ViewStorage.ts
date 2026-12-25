import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

/**
 * The views that list what is cleaned up later: statistics and ad accounts. The library logs every
 * event a view takes in (`in:`), to fold them all again when one of them is rewritten: work that grows
 * with the workspace's whole history each time one post or ad account goes. So these views keep no
 * log, and an event of its own tells them what a rewrite left. They don't take the rewrite itself
 * (`rev:`) either: with nothing to change, it would look like the only events they ever had.
 * `UNLOGGED_VIEW_OBJECTS` is a regular expression for SQL too.
 */
export const UNLOGGED_VIEW_OBJECTS = String.raw`^Peal\.Workspace(Ads|(Organic)?Analytics)View(V\d+)?/`;
const unloggedView = new RegExp(UNLOGGED_VIEW_OBJECTS, "u");
const viewObject = /^Peal\.\w+View(V\d+)?\//u;

/** Whether `object` names a persisted domain view instance. */
export const isViewObject = (object: string): boolean => viewObject.test(object);

/** Whether `key` is a row that a view without a log does without. */
export const isUnkeptInput = (object: string, key: string): boolean =>
  (key.startsWith("in:") || key.startsWith("rev:")) && unloggedView.test(object);

/** How many objects a view remembers it heard from, besides the ones it lists. */
export const maxUnlistedSources = 1000;

const PerSource = Schema.Record(Schema.String, Schema.Unknown);
const ViewSnapshot = Schema.Struct({
  checkpoints: PerSource,
  emitted: Schema.optionalKey(PerSource),
  folded: Schema.optionalKey(PerSource),
  last: Schema.optionalKey(Schema.Struct({ stream: Schema.String })),
  state: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
});
const decodeViewSnapshot = Schema.decodeUnknownOption(ViewSnapshot);
const isList = Schema.is(PerSource);
const hasRevisions = Schema.is(Schema.Struct({ taken: PerSource }));

/** Whether a list of the view has an entry for the object. A campaign's id starts with its workspace. */
const isListed = (lists: readonly (typeof PerSource.Type)[], source: string): boolean => {
  const id = source.slice(source.indexOf("/") + 1);
  const withoutWorkspace = id.slice(id.indexOf(":") + 1);

  return lists.some((list) => Object.hasOwn(list, id) || Object.hasOwn(list, withoutWorkspace));
};

/**
 * A view also counts the rewrites it took from each object, in a row it writes again for each one:
 * a workspace that removes posts all the time would pay for every post it ever removed. This keeps
 * the last `maxUnlistedSources` objects that came in. All it is for is to skip a rewrite that is
 * delivered twice, and taking one again changes nothing: the event is already gone or replaced.
 */
const withRecentRevisions = <Value>(value: Value): Value => {
  if (!hasRevisions(value)) {
    return value;
  }
  const { taken } = value;
  const recent = new Set(Object.keys(taken).slice(-maxUnlistedSources));

  return recent.size < maxUnlistedSources
    ? value
    : { ...value, taken: Record.filter(taken, (_, source) => recent.has(source)) };
};

/**
 * A view's snapshot also says how far it read every object it ever heard from, and it is written
 * again for each event: a workspace that makes and finishes many things would pay for all of them
 * for ever. This keeps what is said of the objects the view still lists, and of the last
 * `maxUnlistedSources` others. All it is for is to skip an event that is delivered twice. The
 * rewrites it took are kept in bounds in the same way.
 */
export const withRecentSources = <Value>(object: string, key: string, value: Value): Value => {
  if ((key !== "snapshot" && key !== "revs") || !viewObject.test(object)) {
    return value;
  }
  if (key === "revs") {
    return withRecentRevisions(value);
  }
  const snapshot = Option.getOrUndefined(decodeViewSnapshot(value));
  if (snapshot === undefined) {
    return value;
  }

  const { checkpoints, emitted, folded, last, state } = snapshot;
  const sources = Object.keys(checkpoints);
  const lists = Object.values(state ?? {}).filter(isList);
  const leaving = new Set(
    sources.length <= maxUnlistedSources
      ? []
      : sources
          .filter((source) => source !== last?.stream && !isListed(lists, source))
          .slice(0, -maxUnlistedSources),
  );
  const recent = (perSource: typeof PerSource.Type): typeof PerSource.Type => {
    const kept = Record.filter(perSource, (_, source) => !leaving.has(source));
    // The one heard from last goes to the end: the order says which ones leave first.
    const latest = last === undefined ? undefined : kept[last.stream];

    return last === undefined || latest === undefined
      ? kept
      : { ...Record.remove(kept, last.stream), [last.stream]: latest };
  };

  return {
    ...value,
    checkpoints: recent(checkpoints),
    ...(emitted === undefined ? {} : { emitted: recent(emitted) }),
    ...(folded === undefined ? {} : { folded: recent(folded) }),
  };
};
