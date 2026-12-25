import { cleanedUpAdAccountName } from "@peal/domain";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** The base key a domain view persists its snapshot under. */
export const SNAPSHOT_KEY = "snapshot";
/** Prefix for append-only delta rows folded into `snapshot` on compaction. */
export const SNAPSHOT_DELTA_PREFIX = "snapshot+";
/** Maximum number of delta rows before an atomic compaction rewrites `snapshot`. */
export const MAX_SNAPSHOT_DELTAS = 128;
/** Hard upper bound on accumulated delta bytes before forcing compaction. */
export const MAX_SNAPSHOT_DELTA_BYTES = 4 * 1024 * 1024;

const DELTA_SEQ_WIDTH = 6;
const SNAPSHOT_PARTS = ["checkpoints", "emitted", "folded"] as const;
const EXCLUDED_REST_KEYS = new Set<string>(["state", ...SNAPSHOT_PARTS]);

type JsonValue = Schema.Json;
type JsonRecord = Readonly<Record<string, JsonValue | undefined>>;

export interface BaseSnapshotIdentity {
  readonly baseHash: string;
  readonly baseSeq: number;
}

const RecordDeltaSchema = Schema.Struct({
  del: Schema.Array(Schema.String),
  set: Schema.Record(Schema.String, Schema.Json),
});

export type RecordDelta = typeof RecordDeltaSchema.Type;

const ViewSnapshotDeltaSchema = Schema.Struct({
  baseHash: Schema.String,
  baseSeq: Schema.Finite,
  lists: Schema.Record(Schema.String, RecordDeltaSchema),
  parts: Schema.Record(Schema.String, RecordDeltaSchema),
  plain: Schema.Record(Schema.String, Schema.Json),
  rest: Schema.Record(Schema.String, Schema.Json),
});

export type ViewSnapshotDelta = typeof ViewSnapshotDeltaSchema.Type;

export const decodeViewSnapshotDeltaOption = Schema.decodeUnknownOption(ViewSnapshotDeltaSchema);

export const isSnapshotDeltaKey = (key: string): boolean => key.startsWith(SNAPSHOT_DELTA_PREFIX);

export const snapshotDeltaKey = (seq: number): string =>
  `${SNAPSHOT_DELTA_PREFIX}${String(seq).padStart(DELTA_SEQ_WIDTH, "0")}`;

export const parseSnapshotDeltaSeq = (key: string): number | undefined => {
  if (!isSnapshotDeltaKey(key)) {
    return undefined;
  }
  const suffix = key.slice(SNAPSHOT_DELTA_PREFIX.length);
  if (!/^\d+$/u.test(suffix)) {
    return undefined;
  }
  const parsed = Number.parseInt(suffix, 10);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
};

const isPlainRecord = <Value>(value: Value): value is Extract<Value, JsonRecord> => {
  if (!Predicate.isObject(value) || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);

  return proto === Object.prototype || proto === null;
};

const isJsonArray = (value: JsonValue | undefined): value is Schema.JsonArray =>
  Array.isArray(value);

const asPlainRecord = <Value>(value: Value): JsonRecord | undefined => {
  if (!Predicate.isObject(value) || Array.isArray(value)) {
    return undefined;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return undefined;
  }

  return isPlainRecord(value) ? value : undefined;
};

const isFiniteNumber = Schema.is(Schema.Finite);

/** Reads the numeric `seq` field of a view snapshot (defaults to `0` if absent). */
export const readSnapshotSeq = (snapshot: JsonValue | undefined): number => {
  const rec = asPlainRecord(snapshot);
  const seq = rec?.["seq"];

  return isFiniteNumber(seq) ? seq : 0;
};

/** Whether `delta` was computed against the exact base `snapshot` row identified by `base`. */
export const matchesBaseIdentity = (
  delta: ViewSnapshotDelta,
  base: BaseSnapshotIdentity,
): boolean => delta.baseHash === base.baseHash && delta.baseSeq === base.baseSeq;

const setOwn = <Value>(target: Record<string, Value>, key: string, value: Value): void => {
  if (key === "__proto__") {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  } else {
    target[key] = value;
  }
};

const sameJsonArray = (left: Schema.JsonArray, right: Schema.JsonArray): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (!sameJsonValue(left[index], right[index])) {
      return false;
    }
  }

  return true;
};

const countDefinedValues = (record: JsonRecord): number => {
  let count = 0;
  for (const value of Object.values(record)) {
    if (value !== undefined) {
      count += 1;
    }
  }

  return count;
};

const sameJsonRecord = (left: JsonRecord, right: JsonRecord): boolean => {
  let leftDefined = 0;
  for (const [key, leftVal] of Object.entries(left)) {
    if (leftVal === undefined) {
      continue;
    }
    leftDefined += 1;
    if (!Object.hasOwn(right, key) || !sameJsonValue(leftVal, right[key])) {
      return false;
    }
  }

  return leftDefined === countDefinedValues(right);
};

/**
 * Structural JSON equality with O(1) reference short-circuit.
 * Treats missing object keys and `undefined`-valued keys identically, matching `JSON.stringify`.
 */
export const sameJsonValue = (
  left: JsonValue | undefined,
  right: JsonValue | undefined,
): boolean => {
  if (left === right) {
    return true;
  }
  if (isJsonArray(left)) {
    return isJsonArray(right) && sameJsonArray(left, right);
  }
  if (isJsonArray(right)) {
    return false;
  }
  const leftRec = asPlainRecord(left);
  const rightRec = asPlainRecord(right);

  return leftRec !== undefined && rightRec !== undefined && sameJsonRecord(leftRec, rightRec);
};

const diffRecord = (prev: JsonRecord, next: JsonRecord): RecordDelta => {
  const set: Record<string, JsonValue> = {};
  const del: string[] = [];

  for (const [id, nextVal] of Object.entries(next)) {
    if (nextVal !== undefined && (!Object.hasOwn(prev, id) || !sameJsonValue(prev[id], nextVal))) {
      setOwn(set, id, nextVal);
    }
  }
  for (const [id, prevVal] of Object.entries(prev)) {
    if (prevVal !== undefined && (!Object.hasOwn(next, id) || next[id] === undefined)) {
      del.push(id);
    }
  }

  return { del, set };
};

const patchRecord = (
  prev: JsonRecord,
  delta: RecordDelta,
  moveToEnd: string | undefined,
): Schema.JsonObject => {
  const next: Record<string, JsonValue> = {};
  for (const [id, value] of Object.entries(prev)) {
    if (value !== undefined) {
      setOwn(next, id, value);
    }
  }
  for (const id of delta.del) {
    delete next[id];
  }
  for (const [id, value] of Object.entries(delta.set)) {
    setOwn(next, id, value);
  }
  if (moveToEnd !== undefined && Object.hasOwn(next, moveToEnd)) {
    const latest = next[moveToEnd];
    delete next[moveToEnd];
    if (latest !== undefined) {
      setOwn(next, moveToEnd, latest);
    }
  }

  return next;
};

/**
 * Scrubbing a disconnected ad account replaces its name and spend in place without deleting
 * its map key. Compacting on that write removes the pre-scrub name/spend from Postgres right away.
 */
const isScrubbedAdAccountEntry = (value: JsonValue | undefined): boolean => {
  const entry = asPlainRecord(value);

  return (
    entry !== undefined &&
    entry["status"] === "disconnected" &&
    entry["currentMonthSpendCents"] === 0 &&
    entry["displayName"] === cleanedUpAdAccountName
  );
};

const hasRemovedKey = (prev: JsonRecord, next: JsonRecord): boolean =>
  Object.entries(prev).some(
    ([key, prevVal]) =>
      prevVal !== undefined && (!Object.hasOwn(next, key) || next[key] === undefined),
  );

const hasScrubbedAccountUpdate = (prevList: JsonRecord, diff: RecordDelta): boolean =>
  Object.entries(diff.set).some(
    ([entryId, entryVal]) => Object.hasOwn(prevList, entryId) && isScrubbedAdAccountEntry(entryVal),
  );

const clearsFieldValue = (
  prevRaw: JsonValue | undefined,
  prevList: JsonRecord | undefined,
  nextVal: JsonValue,
  nextList: JsonRecord | undefined,
): boolean =>
  (prevList !== undefined && nextList === undefined) ||
  (prevRaw !== undefined && prevRaw !== null && nextVal === null);

const diffStateFields = (
  prevState: JsonRecord,
  nextState: JsonRecord,
):
  | {
      readonly lists: Readonly<Record<string, RecordDelta>>;
      readonly plain: Readonly<Record<string, JsonValue>>;
    }
  | undefined => {
  if (hasRemovedKey(prevState, nextState)) {
    return undefined;
  }
  const lists: Record<string, RecordDelta> = {};
  const plain: Record<string, JsonValue> = {};

  for (const [key, nextVal] of Object.entries(nextState)) {
    if (nextVal === undefined) {
      continue;
    }
    const prevRaw = Object.hasOwn(prevState, key) ? prevState[key] : undefined;
    const prevList = asPlainRecord(prevRaw);
    const nextList = asPlainRecord(nextVal);
    // Compact when a record field becomes a non-record or a non-null value transitions to null
    // (for example, WorkspaceMembers.WorkspaceErased nulling workspace metadata).
    if (clearsFieldValue(prevRaw, prevList, nextVal, nextList)) {
      return undefined;
    }
    if (prevList === undefined || nextList === undefined) {
      setOwn(plain, key, nextVal);
      continue;
    }
    const diff = diffRecord(prevList, nextList);
    // Compact immediately on any list deletion or disconnected ad account scrub so removed
    // or scrubbed payloads do not linger in the base snapshot or earlier delta rows.
    if (diff.del.length > 0 || hasScrubbedAccountUpdate(prevList, diff)) {
      return undefined;
    }
    setOwn(lists, key, diff);
  }

  return { lists, plain };
};

const diffSnapshotParts = (
  prevRec: JsonRecord,
  nextRec: JsonRecord,
): Readonly<Record<string, RecordDelta>> | undefined => {
  const parts: Record<string, RecordDelta> = {};
  for (const partKey of SNAPSHOT_PARTS) {
    const nextPartRaw = Object.hasOwn(nextRec, partKey) ? nextRec[partKey] : undefined;
    if (nextPartRaw === undefined) {
      continue;
    }
    const nextPart = asPlainRecord(nextPartRaw);
    const prevPartRaw = Object.hasOwn(prevRec, partKey) ? prevRec[partKey] : undefined;
    const prevPart = prevPartRaw === undefined ? {} : asPlainRecord(prevPartRaw);
    if (nextPart === undefined || prevPart === undefined) {
      return undefined;
    }
    setOwn(parts, partKey, diffRecord(prevPart, nextPart));
  }

  return parts;
};

const extractRestFields = (nextRec: JsonRecord): Schema.JsonObject => {
  const rest: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(nextRec)) {
    if (value !== undefined && !EXCLUDED_REST_KEYS.has(key)) {
      setOwn(rest, key, value);
    }
  }

  return rest;
};

/**
 * Computes a minimal delta from `prev` to `next` for a structured view snapshot, bound to the
 * exact `base` (`baseHash`, `baseSeq`) row identity so stale deltas left behind by a downgrade
 * can never be replayed onto a newer `snapshot` row.
 *
 * Returns `undefined` (forcing an atomic full-snapshot compaction) whenever:
 * - either snapshot lacks a plain-object `state` (or has an unexpected part shape),
 * - any `state` key or `state` list entry is removed,
 * - a record field becomes non-record or a non-null state field transitions to `null`, or
 * - a disconnected ad account entry is scrubbed,
 * so removed/scrubbed data never lingers in the base `snapshot` or earlier delta rows.
 */
export const computeSnapshotDelta = (
  prev: JsonValue | undefined,
  next: JsonValue | undefined,
  base: BaseSnapshotIdentity,
): ViewSnapshotDelta | undefined => {
  const prevRec = asPlainRecord(prev);
  const nextRec = asPlainRecord(next);
  const prevState = prevRec === undefined ? undefined : asPlainRecord(prevRec["state"]);
  const nextState = nextRec === undefined ? undefined : asPlainRecord(nextRec["state"]);
  if (
    prevRec === undefined ||
    nextRec === undefined ||
    prevState === undefined ||
    nextState === undefined
  ) {
    return undefined;
  }

  const stateDiff = diffStateFields(prevState, nextState);
  const parts = diffSnapshotParts(prevRec, nextRec);
  if (stateDiff === undefined || parts === undefined) {
    return undefined;
  }

  return {
    baseHash: base.baseHash,
    baseSeq: base.baseSeq,
    lists: stateDiff.lists,
    parts,
    plain: stateDiff.plain,
    rest: extractRestFields(nextRec),
  };
};

const applyStateDelta = (
  prevState: JsonRecord,
  delta: ViewSnapshotDelta,
): Schema.JsonObject | undefined => {
  const nextState: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(prevState)) {
    if (value !== undefined) {
      setOwn(nextState, key, value);
    }
  }
  for (const [key, value] of Object.entries(delta.plain)) {
    setOwn(nextState, key, value);
  }
  for (const [key, listDelta] of Object.entries(delta.lists)) {
    const prevList = Object.hasOwn(prevState, key) ? asPlainRecord(prevState[key]) : undefined;
    if (prevList === undefined) {
      return undefined;
    }
    setOwn(nextState, key, patchRecord(prevList, listDelta, undefined));
  }

  return nextState;
};

const readLastStream = (rest: Readonly<Record<string, JsonValue>>): string | undefined => {
  const lastValue = Object.hasOwn(rest, "last") ? asPlainRecord(rest["last"]) : undefined;
  const stream = lastValue?.["stream"];

  return Predicate.isString(stream) ? stream : undefined;
};

/**
 * Reconstructs the next view snapshot by applying `delta` onto `prev`.
 * Preserves the recency key order of `checkpoints`, `emitted`, and `folded`
 * (`last.stream` moved to the end, matching `ViewStorage.withRecentSources`).
 */
export const applySnapshotDelta = (
  prev: JsonValue | undefined,
  delta: ViewSnapshotDelta,
): Schema.JsonObject | undefined => {
  const prevRec = asPlainRecord(prev);
  const prevState = prevRec === undefined ? undefined : asPlainRecord(prevRec["state"]);
  if (prevRec === undefined || prevState === undefined) {
    return undefined;
  }
  const nextState = applyStateDelta(prevState, delta);
  if (nextState === undefined) {
    return undefined;
  }

  const next: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(delta.rest)) {
    setOwn(next, key, value);
  }
  setOwn(next, "state", nextState);

  const lastStream = readLastStream(delta.rest);
  for (const [partKey, partDelta] of Object.entries(delta.parts)) {
    const prevPartRaw = Object.hasOwn(prevRec, partKey) ? prevRec[partKey] : undefined;
    const basePart = asPlainRecord(prevPartRaw) ?? {};
    setOwn(next, partKey, patchRecord(basePart, partDelta, lastStream));
  }

  return next;
};

export interface DeltaChainReplayResult {
  readonly appliedDeltaBytes: number;
  readonly appliedDeltaKeys: readonly string[];
  readonly maxSeq: number;
  readonly staleDeltaKeys: readonly string[];
  readonly value: JsonValue;
}

/**
 * Replays sorted decoded delta entries onto `baseValue`, stopping immediately if any delta fails
 * schema decoding, does not match `base` (`baseHash`, `baseSeq`), or cannot apply cleanly.
 * Any mismatched or trailing delta keys are returned in `staleDeltaKeys` for eager cleanup.
 */
export const replayVerifiedDeltas = (
  baseValue: JsonValue,
  base: BaseSnapshotIdentity,
  deltas: readonly {
    readonly key: string;
    readonly length: number;
    readonly parsed: JsonValue | undefined;
  }[],
): DeltaChainReplayResult => {
  let value = baseValue;
  let appliedDeltaBytes = 0;
  let maxSeq = 0;
  const appliedDeltaKeys: string[] = [];

  for (let index = 0; index < deltas.length; index += 1) {
    const entry = deltas[index];
    if (entry === undefined) {
      continue;
    }
    const decoded =
      entry.parsed === undefined
        ? undefined
        : Option.getOrUndefined(decodeViewSnapshotDeltaOption(entry.parsed));
    const applied =
      decoded !== undefined && matchesBaseIdentity(decoded, base)
        ? applySnapshotDelta(value, decoded)
        : undefined;
    if (applied === undefined) {
      return {
        appliedDeltaBytes,
        appliedDeltaKeys,
        maxSeq,
        staleDeltaKeys: deltas.slice(index).map((item) => item.key),
        value,
      };
    }
    value = applied;
    appliedDeltaBytes += entry.length;
    appliedDeltaKeys.push(entry.key);
    const seq = parseSnapshotDeltaSeq(entry.key);
    if (seq !== undefined && seq > maxSeq) {
      maxSeq = seq;
    }
  }

  return {
    appliedDeltaBytes,
    appliedDeltaKeys,
    maxSeq,
    staleDeltaKeys: [],
    value,
  };
};

/** Whether an existing delta chain should be folded into `snapshot` before computing another diff. */
export const shouldCompactBeforeDelta = (input: {
  readonly baseLength: number;
  readonly deltaBytes: number;
  readonly deltaCount: number;
}): boolean =>
  input.deltaCount >= MAX_SNAPSHOT_DELTAS ||
  input.deltaBytes > input.baseLength / 2 ||
  input.deltaBytes >= MAX_SNAPSHOT_DELTA_BYTES;

/** Whether an encoded delta is too large relative to the base snapshot and should compact instead. */
export const shouldCompactAfterDelta = (input: {
  readonly baseLength: number;
  readonly deltaBytes: number;
  readonly nextDeltaLength: number;
}): boolean =>
  input.nextDeltaLength >= input.baseLength ||
  input.deltaBytes + input.nextDeltaLength > MAX_SNAPSHOT_DELTA_BYTES;
