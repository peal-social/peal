import * as Predicate from "effect/Predicate";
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

/** Whether `key` is a row that a view without a log does without. */
export const isUnkeptInput = (object: string, key: string): boolean =>
  (key.startsWith("in:") || key.startsWith("rev:")) && unloggedView.test(object);

/** How many objects a view remembers it heard from, besides the ones it lists. */
export const maxUnlistedSources = 1000;

const PerSource = Schema.Record(Schema.String, Schema.Unknown);
type PerSourceMap = typeof PerSource.Type;
type PerSourceValue = PerSourceMap[string];

const isPerSource = <Value>(value: Value): value is Value & PerSourceMap =>
  Predicate.isReadonlyObject(value);

interface ParsedSnapshot {
  readonly checkpoints: PerSourceMap;
  readonly emitted: PerSourceMap | undefined;
  readonly folded: PerSourceMap | undefined;
  readonly lastStream: string | undefined;
  readonly state: PerSourceMap | null;
}

const readOptionalRecord = (
  record: PerSourceMap,
  field: string,
): { readonly ok: true; readonly value: PerSourceMap | undefined } | { readonly ok: false } => {
  if (!Object.hasOwn(record, field)) {
    return { ok: true, value: undefined };
  }
  const raw = record[field];
  return isPerSource(raw) ? { ok: true, value: raw } : { ok: false };
};

const readOptionalLastStream = (
  record: PerSourceMap,
): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false } => {
  if (!Object.hasOwn(record, "last")) {
    return { ok: true, value: undefined };
  }
  const rawLast = record["last"];
  if (!isPerSource(rawLast) || !Object.hasOwn(rawLast, "stream")) {
    return { ok: false };
  }
  const stream = rawLast["stream"];
  return Predicate.isString(stream) ? { ok: true, value: stream } : { ok: false };
};

const parseSnapshot = <Value>(value: Value): ParsedSnapshot | undefined => {
  if (
    !isPerSource(value) ||
    !Object.hasOwn(value, "checkpoints") ||
    !Object.hasOwn(value, "state")
  ) {
    return undefined;
  }
  const checkpoints = value["checkpoints"];
  const rawState = value["state"];
  if (!isPerSource(checkpoints) || (rawState !== null && !isPerSource(rawState))) {
    return undefined;
  }

  const emitted = readOptionalRecord(value, "emitted");
  const folded = readOptionalRecord(value, "folded");
  const lastStream = readOptionalLastStream(value);
  if (!emitted.ok || !folded.ok || !lastStream.ok) {
    return undefined;
  }

  return {
    checkpoints,
    emitted: emitted.value,
    folded: folded.value,
    lastStream: lastStream.value,
    state: rawState,
  };
};

const hasOwnInAny = (lists: readonly PerSourceMap[], key: string): boolean => {
  for (const list of lists) {
    if (Object.hasOwn(list, key)) {
      return true;
    }
  }
  return false;
};

/** Whether a list of the view has an entry for the object. A campaign's id starts with its workspace. */
const isListed = (lists: readonly PerSourceMap[], source: string): boolean => {
  const slash = source.indexOf("/");
  const id = slash === -1 ? source : source.slice(slash + 1);
  if (hasOwnInAny(lists, id)) {
    return true;
  }
  const colon = id.indexOf(":");
  return colon !== -1 && hasOwnInAny(lists, id.slice(colon + 1));
};

const extractStateLists = (state: PerSourceMap | null): readonly PerSourceMap[] => {
  if (state === null) {
    return [];
  }
  const lists: PerSourceMap[] = [];
  for (const entry of Object.values(state)) {
    if (isPerSource(entry)) {
      lists.push(entry);
    }
  }
  return lists;
};

const collectLeavingSources = (
  sources: readonly string[],
  state: PerSourceMap | null,
  lastStream: string | undefined,
): ReadonlySet<string> | undefined => {
  if (sources.length <= maxUnlistedSources) {
    return undefined;
  }

  const lists = extractStateLists(state);
  const unlisted: string[] = [];
  for (const source of sources) {
    if (source !== lastStream && !isListed(lists, source)) {
      unlisted.push(source);
    }
  }

  return unlisted.length > maxUnlistedSources
    ? new Set(unlisted.slice(0, unlisted.length - maxUnlistedSources))
    : undefined;
};

const isLastOwnKey = (
  record: PerSourceMap,
  target: string,
  knownKeys?: readonly string[],
): boolean => {
  if (knownKeys !== undefined) {
    return knownKeys.at(-1) === target;
  }

  let lastKey: string | undefined;
  for (const key in record) {
    if (Object.hasOwn(record, key)) {
      lastKey = key;
    }
  }
  return lastKey === target;
};

const moveKeyToEnd = (perSource: PerSourceMap, lastStream: string): PerSourceMap => {
  const entries: Array<readonly [string, PerSourceValue]> = [];
  for (const source in perSource) {
    if (Object.hasOwn(perSource, source) && source !== lastStream) {
      entries.push([source, perSource[source]]);
    }
  }
  entries.push([lastStream, perSource[lastStream]]);
  return Object.fromEntries(entries);
};

const filterAndMove = (
  perSource: PerSourceMap,
  leaving: ReadonlySet<string>,
  lastStream: string | undefined,
  hasLatest: boolean,
): PerSourceMap => {
  const entries: Array<readonly [string, PerSourceValue]> = [];
  let removed = false;
  for (const source in perSource) {
    if (!Object.hasOwn(perSource, source)) {
      continue;
    }
    if (leaving.has(source)) {
      removed = true;
      continue;
    }
    if (hasLatest && source === lastStream) {
      continue;
    }
    entries.push([source, perSource[source]]);
  }
  if (hasLatest && lastStream !== undefined) {
    entries.push([lastStream, perSource[lastStream]]);
  }

  return removed || hasLatest ? Object.fromEntries(entries) : perSource;
};

const prunePerSource = (
  perSource: PerSourceMap,
  leaving: ReadonlySet<string> | undefined,
  lastStream: string | undefined,
  knownKeys?: readonly string[],
): PerSourceMap => {
  const hasLatest =
    lastStream !== undefined &&
    leaving?.has(lastStream) !== true &&
    Object.hasOwn(perSource, lastStream) &&
    perSource[lastStream] !== undefined;

  if (leaving === undefined) {
    return !hasLatest || isLastOwnKey(perSource, lastStream, knownKeys)
      ? perSource
      : moveKeyToEnd(perSource, lastStream);
  }

  return filterAndMove(perSource, leaving, lastStream, hasLatest);
};

/**
 * A view also counts the rewrites it took from each object, in a row it writes again for each one:
 * a workspace that removes posts all the time would pay for every post it ever removed. This keeps
 * the last `maxUnlistedSources` objects that came in. All it is for is to skip a rewrite that is
 * delivered twice, and taking one again changes nothing: the event is already gone or replaced.
 */
const withRecentRevisions = <Value>(value: Value): Value => {
  if (!isPerSource(value) || !Object.hasOwn(value, "taken")) {
    return value;
  }
  const taken = value["taken"];
  if (!isPerSource(taken)) {
    return value;
  }

  const keys = Object.keys(taken);
  if (keys.length <= maxUnlistedSources) {
    return value;
  }

  const entries: Array<readonly [string, PerSourceValue]> = [];
  for (let index = keys.length - maxUnlistedSources; index < keys.length; index += 1) {
    const source = keys[index];
    if (source !== undefined) {
      entries.push([source, taken[source]]);
    }
  }

  return { ...value, taken: Object.fromEntries(entries) };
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

  const snapshot = parseSnapshot(value);
  if (snapshot === undefined) {
    return value;
  }

  const { checkpoints, emitted, folded, lastStream, state } = snapshot;
  const sources = Object.keys(checkpoints);
  const leaving = collectLeavingSources(sources, state, lastStream);
  const nextCheckpoints = prunePerSource(checkpoints, leaving, lastStream, sources);
  const nextEmitted =
    emitted === undefined ? undefined : prunePerSource(emitted, leaving, lastStream);
  const nextFolded = folded === undefined ? undefined : prunePerSource(folded, leaving, lastStream);

  if (nextCheckpoints === checkpoints && nextEmitted === emitted && nextFolded === folded) {
    return value;
  }

  return {
    ...value,
    checkpoints: nextCheckpoints,
    ...(nextEmitted === undefined ? {} : { emitted: nextEmitted }),
    ...(nextFolded === undefined ? {} : { folded: nextFolded }),
  };
};
