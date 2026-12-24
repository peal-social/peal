import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

/**
 * The views that list statistics. The library logs every event a view takes in, to fold them all
 * again when one of them is rewritten: work that grows with the workspace's whole history each time
 * one post is removed. Nothing is ever changed in a statistic, only removed, and an event of its own
 * says so. So these views keep no log. `STATISTICS_VIEW_OBJECTS` is the same for a regular
 * expression in SQL.
 */
export const STATISTICS_VIEW_OBJECTS = String.raw`^Peal\.Workspace(Organic)?AnalyticsView(V\d+)?/`;
const statisticsView = new RegExp(STATISTICS_VIEW_OBJECTS, "u");
const viewObject = /^Peal\.\w+View(V\d+)?\//u;

/** Whether `key` is a row of the log a view of statistics does without. */
export const isUnkeptInput = (object: string, key: string): boolean =>
  key.startsWith("in:") && statisticsView.test(object);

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

/** Whether a list of the view has an entry for the object. A campaign's id starts with its workspace. */
const isListed = (lists: readonly (typeof PerSource.Type)[], source: string): boolean => {
  const id = source.slice(source.indexOf("/") + 1);
  const withoutWorkspace = id.slice(id.indexOf(":") + 1);

  return lists.some((list) => Object.hasOwn(list, id) || Object.hasOwn(list, withoutWorkspace));
};

/**
 * A view's snapshot also says how far it read every object it ever heard from, and it is written
 * again for each event: a workspace that makes and finishes many things would pay for all of them
 * for ever. This keeps what is said of the objects the view still lists, and of the last
 * `maxUnlistedSources` others. All it is for is to skip an event that is delivered twice.
 */
export const withRecentSources = <Value>(object: string, key: string, value: Value): Value => {
  if (key !== "snapshot" || !viewObject.test(object)) {
    return value;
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
