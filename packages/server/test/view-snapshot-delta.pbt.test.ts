import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  cleanedUpAdAccountName,
  CreatePost,
  PealApi,
  SchedulePost,
  UpdatePost,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { sha256Hex } from "../src/db/OperationalStoreTypes.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePublishDispatcherMemory,
  PealRuntimePostgres,
} from "../src/runtime/PealRuntime.ts";
import { ViewSnapshotDeltasEnabled } from "../src/runtime/PostgresClusterRuntime.ts";
import {
  applySnapshotDelta,
  computeSnapshotDelta,
  isSnapshotDeltaKey,
  MAX_SNAPSHOT_DELTA_BYTES,
  MAX_SNAPSHOT_DELTAS,
  parseSnapshotDeltaSeq,
  readSnapshotSeq,
  replayVerifiedDeltas,
  sameJsonValue,
  shouldCompactAfterDelta,
  shouldCompactBeforeDelta,
  SNAPSHOT_KEY,
  snapshotDeltaKey,
} from "../src/runtime/ViewSnapshotDelta.ts";
import { withRecentSources } from "../src/runtime/ViewStorage.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";

const VIEW_OBJECT = "Peal.WorkspacePostsView/ws_pbt";
const JsonString = Schema.fromJsonString(Schema.Json);
const encodeJson = Schema.encodeEffect(JsonString);
const decodeJson = Schema.decodeEffect(JsonString);

type JsonVal = Schema.Json;
type JsonRec = Record<string, JsonVal>;
type FakeSqlRow = Readonly<Record<string, boolean | number | string | null>>;
type FakeSqlParams = ReadonlyArray<boolean | number | string | null | undefined>;

const actionGen = gen.oneOf([
  gen.record({
    id: gen.oneOf([
      gen.constant("p_0"),
      gen.constant("p_1"),
      gen.constant("p_2"),
      gen.constant("p_3"),
      gen.constant("p_4"),
      gen.constant("p_5"),
      gen.constant("p_6"),
      gen.constant("p_7"),
    ]),
    kind: gen.constant("upsertPost" as const),
    scheduledAt: gen.oneOf([gen.constant(null), gen.constant("2027-04-01T10:00:00.000Z")]),
    status: gen.oneOf([
      gen.constant("draft" as const),
      gen.constant("scheduled" as const),
      gen.constant("published" as const),
    ]),
    tags: gen.array(gen.oneOf([gen.constant("launch"), gen.constant("q1"), gen.constant("eng")]), {
      maxLength: 3,
      minLength: 0,
    }),
    text: gen.string({ maxLength: 60, minLength: 1 }),
    withEmitted: gen.bool(),
    withFolded: gen.bool(),
  }),
  gen.record({
    id: gen.oneOf([
      gen.constant("p_0"),
      gen.constant("p_1"),
      gen.constant("p_2"),
      gen.constant("p_3"),
    ]),
    kind: gen.constant("deletePost" as const),
  }),
  gen.record({
    id: gen.oneOf([gen.constant("ad_1"), gen.constant("ad_2")]),
    kind: gen.constant("scrubAccount" as const),
  }),
  gen.record({
    kind: gen.constant("toggleMeta" as const),
    value: gen.oneOf([gen.constant(null), gen.constant("note_a"), gen.constant("note_b")]),
  }),
  gen.constant({ kind: "dropStateKey" as const }),
  gen.constant({ kind: "nullState" as const }),
  gen.constant({ kind: "deleteSnapshot" as const }),
]);

interface SimulatedStore {
  readonly rows: Map<string, string>;
  baseHash: string;
  baseLength: number;
  baseSeq: number;
  deltaBytes: number;
  deltaKeys: string[];
  nextSeq: number;
  value: JsonVal | undefined;
}

const compareStringsAsc = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;

  return 0;
};

const isJsonObject = Schema.is(Schema.JsonObject);

const asRecord = (value: JsonVal | undefined): Schema.JsonObject => {
  if (value === undefined || !isJsonObject(value)) {
    return {};
  }

  return value;
};

const setJsonKey = (obj: Schema.JsonObject, key: string, val: JsonVal): Schema.JsonObject => {
  const next: JsonRec = {};
  for (const [entryKey, entryVal] of Object.entries(obj)) {
    next[entryKey] = entryVal;
  }
  next[key] = val;

  return next;
};

const removeJsonKey = (obj: Schema.JsonObject, key: string): Schema.JsonObject => {
  const next: JsonRec = {};
  for (const [entryKey, entryVal] of Object.entries(obj)) {
    if (entryKey !== key) {
      next[entryKey] = entryVal;
    }
  }

  return next;
};

const keysOfPart = (snapshot: JsonVal | undefined, part: string): readonly string[] => {
  const rec = asRecord(snapshot);
  const sub = rec[part];

  return sub !== undefined && isJsonObject(sub) ? Object.keys(sub) : [];
};

const reconstructFromRows = (rows: ReadonlyMap<string, string>) =>
  Effect.gen(function* () {
    const baseRaw = rows.get(SNAPSHOT_KEY);
    if (baseRaw === undefined) {
      return undefined;
    }
    const baseValue: JsonVal = yield* decodeJson(baseRaw);
    const baseHash = yield* sha256Hex(baseRaw);
    const baseSeq = readSnapshotSeq(baseValue);
    const deltaKeys = [...rows.keys()].filter(isSnapshotDeltaKey).toSorted(compareStringsAsc);
    const deltas: Array<{
      readonly key: string;
      readonly length: number;
      readonly parsed: JsonVal | undefined;
    }> = [];
    for (const key of deltaKeys) {
      const raw = rows.get(key);
      if (raw === undefined) {
        continue;
      }
      const parsed = yield* decodeJson(raw);
      deltas.push({ key, length: raw.length, parsed });
    }
    const replayed = replayVerifiedDeltas(baseValue, { baseHash, baseSeq }, deltas);
    expect(replayed.staleDeltaKeys).toEqual([]);

    return replayed.value;
  });

const writeSimulated = (store: SimulatedStore, snapshot: JsonVal) =>
  Effect.gen(function* () {
    const kept = withRecentSources(VIEW_OBJECT, SNAPSHOT_KEY, snapshot);
    if (
      store.rows.has(SNAPSHOT_KEY) &&
      !shouldCompactBeforeDelta({
        baseLength: store.baseLength,
        deltaBytes: store.deltaBytes,
        deltaCount: store.deltaKeys.length,
      })
    ) {
      const delta = computeSnapshotDelta(store.value, kept, {
        baseHash: store.baseHash,
        baseSeq: store.baseSeq,
      });
      if (delta !== undefined) {
        const encoded = yield* encodeJson(delta);
        if (
          !shouldCompactAfterDelta({
            baseLength: store.baseLength,
            deltaBytes: store.deltaBytes,
            nextDeltaLength: encoded.length,
          })
        ) {
          const key = snapshotDeltaKey(store.nextSeq);
          store.rows.set(key, encoded);
          store.deltaKeys = [...store.deltaKeys, key];
          store.deltaBytes += encoded.length;
          store.nextSeq += 1;
          store.value = kept;

          return kept;
        }
      }
    }

    for (const key of store.rows.keys()) {
      if (isSnapshotDeltaKey(key)) {
        store.rows.delete(key);
      }
    }
    const fullText = yield* encodeJson(kept);
    store.rows.set(SNAPSHOT_KEY, fullText);
    store.baseHash = yield* sha256Hex(fullText);
    store.baseLength = fullText.length;
    store.baseSeq = readSnapshotSeq(kept);
    store.deltaBytes = 0;
    store.deltaKeys = [];
    store.nextSeq = 1;
    store.value = kept;

    return kept;
  });

describe("ViewSnapshotDelta properties and unit invariants", () => {
  propTest(
    "reconstructs exact reference snapshots and recency key order across arbitrary edit, delete, scrub, null, and reset sequences",
    { maxRuns: 40, timeout: 30_000 },
    property(gen.array(actionGen, { maxLength: 60, minLength: 1 }), async (actions) => {
      const store: SimulatedStore = {
        baseHash: "",
        baseLength: 0,
        baseSeq: 0,
        deltaBytes: 0,
        deltaKeys: [],
        nextSeq: 1,
        rows: new Map(),
        value: undefined,
      };
      let reference: JsonVal | undefined;
      let seq = 0;
      let version = 0;

      for (const action of actions) {
        if (action.kind === "deleteSnapshot") {
          store.rows.clear();
          store.baseLength = 0;
          store.deltaBytes = 0;
          store.deltaKeys = [];
          store.nextSeq = 1;
          store.value = undefined;
          reference = undefined;
          const reloaded = await Effect.runPromise(reconstructFromRows(store.rows));
          expect(reloaded).toBeUndefined();
          continue;
        }

        seq += 1;
        version += 1;
        const prevRec = asRecord(reference);
        const prevCheckpoints = asRecord(prevRec["checkpoints"]);
        const prevEmitted = asRecord(prevRec["emitted"]);
        const prevFolded = asRecord(prevRec["folded"]);
        const prevState = asRecord(prevRec["state"]);
        const prevPosts = asRecord(prevState["posts"]);
        const prevAccounts = asRecord(prevState["accounts"]);

        let deletedPostId: string | undefined;
        let scrubbedAccountSecret: string | undefined;

        const nextSnapshot: JsonVal = Match.value(action).pipe(
          Match.discriminatorsExhaustive("kind")({
            deletePost: (act): JsonVal => {
              if (Object.hasOwn(prevPosts, act.id)) {
                deletedPostId = act.id;
              }
              const nextPosts = removeJsonKey(prevPosts, act.id);

              return {
                checkpoints: prevCheckpoints,
                seq,
                state: setJsonKey(prevState, "posts", nextPosts),
                version,
              };
            },
            dropStateKey: (): JsonVal => ({
              checkpoints: prevCheckpoints,
              seq,
              state: removeJsonKey(prevState, "note"),
              version,
            }),
            nullState: (): JsonVal => ({
              checkpoints: prevCheckpoints,
              seq,
              state: null,
              version,
            }),
            scrubAccount: (act): JsonVal => {
              const existing = asRecord(prevAccounts[act.id]);
              const existingName = existing["displayName"];
              if (Predicate.isString(existingName) && existingName !== cleanedUpAdAccountName) {
                scrubbedAccountSecret = existingName;
              }

              return {
                checkpoints: prevCheckpoints,
                seq,
                state: setJsonKey(
                  prevState,
                  "accounts",
                  setJsonKey(prevAccounts, act.id, {
                    currentMonthSpendCents: 0,
                    displayName: cleanedUpAdAccountName,
                    status: "disconnected",
                  }),
                ),
                version,
              };
            },
            toggleMeta: (act): JsonVal => ({
              checkpoints: prevCheckpoints,
              seq,
              state: setJsonKey(prevState, "note", act.value),
              version,
            }),
            upsertPost: (act): JsonVal => {
              const source = `Post/${act.id}`;
              const nextPosts = setJsonKey(prevPosts, act.id, {
                parts: [{ mediaIds: [], text: act.text }],
                scheduledAt: act.scheduledAt,
                status: act.status,
                tags: [...act.tags],
              });
              const nextAccounts = Object.hasOwn(prevAccounts, "ad_1")
                ? prevAccounts
                : setJsonKey(prevAccounts, "ad_1", {
                    currentMonthSpendCents: 48_900,
                    displayName: "Secret Ad Account One",
                    status: "disconnected",
                  });
              const nextState = setJsonKey(
                setJsonKey(prevState, "accounts", nextAccounts),
                "posts",
                nextPosts,
              );

              return {
                checkpoints: setJsonKey(prevCheckpoints, source, seq),
                last: { seq, stream: source },
                seq,
                state: nextState,
                version,
                ...(act.withEmitted
                  ? {
                      emitted: setJsonKey(prevEmitted, source, {
                        after: 0,
                        commandId: `cmd_${String(seq)}`,
                        sourceSeq: seq,
                        through: seq,
                      }),
                    }
                  : {}),
                ...(act.withFolded ? { folded: setJsonKey(prevFolded, source, seq) } : {}),
              };
            },
          }),
        );

        const written = await Effect.runPromise(writeSimulated(store, nextSnapshot));
        const expectedText = await Effect.runPromise(encodeJson(written));
        const expected = await Effect.runPromise(decodeJson(expectedText));
        reference = expected;

        const reloaded = await Effect.runPromise(reconstructFromRows(store.rows));
        expect(reloaded).toEqual(expected);
        expect(keysOfPart(reloaded, "checkpoints")).toEqual(keysOfPart(expected, "checkpoints"));
        expect(keysOfPart(reloaded, "emitted")).toEqual(keysOfPart(expected, "emitted"));
        expect(keysOfPart(reloaded, "folded")).toEqual(keysOfPart(expected, "folded"));

        const deltaKeys = [...store.rows.keys()].filter(isSnapshotDeltaKey);
        expect(deltaKeys.length).toBeLessThanOrEqual(MAX_SNAPSHOT_DELTAS);
        expect(store.deltaBytes).toBeLessThanOrEqual(MAX_SNAPSHOT_DELTA_BYTES);

        if (deletedPostId !== undefined) {
          expect(deltaKeys).toHaveLength(0);
        }
        if (scrubbedAccountSecret !== undefined) {
          expect(deltaKeys).toHaveLength(0);
          for (const raw of store.rows.values()) {
            expect(raw).not.toContain(scrubbedAccountSecret);
          }
        }
      }
    }),
  );

  it.effect(
    "crosses compaction boundaries at MAX_SNAPSHOT_DELTAS - 1, MAX_SNAPSHOT_DELTAS, and MAX_SNAPSHOT_DELTAS + 1 identically",
    () =>
      Effect.gen(function* () {
        const store: SimulatedStore = {
          baseHash: "",
          baseLength: 0,
          baseSeq: 0,
          deltaBytes: 0,
          deltaKeys: [],
          nextSeq: 1,
          rows: new Map(),
          value: undefined,
        };
        // Seed a large base snapshot so byte budget does not trigger before MAX_SNAPSHOT_DELTAS.
        const basePosts: JsonRec = {};
        for (let idx = 0; idx < 400; idx += 1) {
          basePosts[`seed_${String(idx)}`] = {
            body: `Synthetic seeded post text ${String(idx)} `.repeat(10),
            status: "published",
          };
        }
        let current: JsonVal = {
          checkpoints: { "Post/seed_0": 1 },
          seq: 1,
          state: { posts: basePosts },
          version: 1,
        };
        yield* writeSimulated(store, current);
        expect(store.deltaKeys).toHaveLength(0);

        for (let step = 1; step <= MAX_SNAPSHOT_DELTAS + 2; step += 1) {
          const postId = `p_${String(step % 3)}`;
          const source = `Post/${postId}`;
          const currentRec = asRecord(current);
          const prevPosts = asRecord(asRecord(currentRec["state"])["posts"]);
          current = {
            checkpoints: setJsonKey(asRecord(currentRec["checkpoints"]), source, step + 1),
            last: { seq: step + 1, stream: source },
            seq: step + 1,
            state: {
              posts: setJsonKey(prevPosts, postId, {
                body: `step ${String(step)}`,
                status: "scheduled",
              }),
            },
            version: step + 1,
          };
          const expectedText = yield* encodeJson(
            withRecentSources(VIEW_OBJECT, SNAPSHOT_KEY, current),
          );
          const expected = yield* decodeJson(expectedText);
          yield* writeSimulated(store, current);

          if (step === MAX_SNAPSHOT_DELTAS - 1) {
            expect(store.deltaKeys).toHaveLength(MAX_SNAPSHOT_DELTAS - 1);
          } else if (step === MAX_SNAPSHOT_DELTAS) {
            expect(store.deltaKeys).toHaveLength(MAX_SNAPSHOT_DELTAS);
          } else if (step === MAX_SNAPSHOT_DELTAS + 1) {
            // Compaction rewrites base snapshot and clears all delta rows.
            expect(store.deltaKeys).toHaveLength(0);
          } else if (step === MAX_SNAPSHOT_DELTAS + 2) {
            expect(store.deltaKeys).toEqual(["snapshot+000001"]);
          }

          const reloaded = yield* reconstructFromRows(store.rows);
          expect(reloaded).toEqual(expected);
        }
      }),
  );

  it("handles prototype keys, undefined properties, and delta key parsing safely", () => {
    expect(isSnapshotDeltaKey("snapshot")).toBe(false);
    expect(isSnapshotDeltaKey("snapshot+000001")).toBe(true);
    expect(snapshotDeltaKey(1)).toBe("snapshot+000001");
    expect(snapshotDeltaKey(128)).toBe("snapshot+000128");
    expect(parseSnapshotDeltaSeq("snapshot+000042")).toBe(42);
    expect(parseSnapshotDeltaSeq("snapshot+000000")).toBeUndefined();
    expect(parseSnapshotDeltaSeq("snapshot+abc")).toBeUndefined();
    expect(parseSnapshotDeltaSeq("snapshot")).toBeUndefined();

    expect(sameJsonValue([1, { x: 2 }], [1, { x: 2 }])).toBe(true);
    expect(sameJsonValue([1, { x: 2 }], [1, { x: 3 }])).toBe(false);

    const prev = { checkpoints: {}, seq: 1, state: { items: { a: { v: 1 } } }, version: 1 };
    const nextItems = { a: { v: 1 } };
    Object.defineProperty(nextItems, "__proto__", {
      configurable: true,
      enumerable: true,
      value: { safe: true },
      writable: true,
    });
    const next = { checkpoints: {}, seq: 2, state: { items: nextItems }, version: 2 };
    const base = { baseHash: "hash_prev", baseSeq: 1 };
    const delta = computeSnapshotDelta(prev, next, base);
    expect(delta).toBeDefined();
    if (delta !== undefined) {
      const applied = applySnapshotDelta(prev, delta);
      expect(applied).toBeDefined();
      const appliedItems = asRecord(asRecord(applied?.["state"])["items"]);
      expect(Object.hasOwn(appliedItems, "__proto__")).toBe(true);
      expect(Object.getPrototypeOf(appliedItems)).toBe(Object.prototype);
    }

    // Privacy compaction: force compaction even when displayName/spend already matched scrubbed
    // values while currency/committedDailyBudgetCents were scrubbed.
    const prevScrubbed = {
      checkpoints: {},
      seq: 1,
      state: {
        accounts: {
          ad_1: {
            committedDailyBudgetCents: 9_900,
            currency: "EUR",
            currentMonthSpendCents: 0,
            displayName: cleanedUpAdAccountName,
            status: "disconnected",
          },
        },
      },
      version: 1,
    };
    const nextScrubbed = {
      checkpoints: {},
      seq: 2,
      state: {
        accounts: {
          ad_1: {
            committedDailyBudgetCents: 0,
            currentMonthSpendCents: 0,
            displayName: cleanedUpAdAccountName,
            status: "disconnected",
          },
        },
      },
      version: 2,
    };
    expect(computeSnapshotDelta(prevScrubbed, nextScrubbed, base)).toBeUndefined();

    // Privacy compaction: force compaction when a non-null state field transitions to null
    // (e.g. WorkspaceMembers.WorkspaceErased) or when a record field becomes non-record.
    const prevWorkspace = {
      checkpoints: {},
      seq: 1,
      state: { members: {}, name: "Private Corp", slug: "private-corp", timeZone: "UTC" },
      version: 1,
    };
    const nextErased = {
      checkpoints: {},
      seq: 2,
      state: { members: {}, name: null, slug: null, timeZone: null },
      version: 2,
    };
    expect(computeSnapshotDelta(prevWorkspace, nextErased, base)).toBeUndefined();

    const nextRecordCleared = {
      checkpoints: {},
      seq: 2,
      state: { members: "cleared", name: "Private Corp", slug: "private-corp", timeZone: "UTC" },
      version: 2,
    };
    expect(computeSnapshotDelta(prevWorkspace, nextRecordCleared, base)).toBeUndefined();

    // Stale delta detection: mismatching baseHash or baseSeq stops replay and flags stale keys.
    const staleDelta = computeSnapshotDelta(
      prev,
      { checkpoints: {}, seq: 2, state: { items: { a: { v: 99 } } }, version: 2 },
      { baseHash: "old_base_hash", baseSeq: 1 },
    );
    expect(staleDelta).toBeDefined();
    if (staleDelta !== undefined) {
      const replayed = replayVerifiedDeltas(prev, { baseHash: "new_base_hash", baseSeq: 1 }, [
        { key: "snapshot+000001", length: 50, parsed: staleDelta },
      ]);
      expect(replayed.appliedDeltaKeys).toEqual([]);
      expect(replayed.staleDeltaKeys).toEqual(["snapshot+000001"]);
      expect(replayed.value).toEqual(prev);
    }
  });
});

interface FakeStoredRow {
  at: number | null;
  value: string;
}

const isString = Schema.is(Schema.String);
const isFiniteNumber = Schema.is(Schema.Finite);

const KEY_CONDITION = /key (>=|<|>|=) \$(\d+)|starts_with\(key, \$(\d+)\)|"key" IN \(([^)]*)\)/gu;

const matchesFakeKeyConditions = (sqlText: string, params: FakeSqlParams, key: string): boolean => {
  const param = (position: string | undefined): string => {
    const val = params[Number(position) - 1];

    return isString(val) ? val : "";
  };
  const holds = (text: string): boolean =>
    [...text.matchAll(KEY_CONDITION)].every(([, operator, bound, prefix, list]) => {
      if (list !== undefined) {
        return list.split(",").some((item) => param(item.trim().slice(1)) === key);
      }
      if (prefix !== undefined) {
        return key.startsWith(param(prefix));
      }
      if (operator === "=") {
        return key === param(bound);
      }
      if (operator === ">=") {
        return key >= param(bound);
      }

      return operator === "<" ? key < param(bound) : key > param(bound);
    });
  const excluded = sqlText.split("AND NOT (")[1];

  return excluded === undefined
    ? holds(sqlText)
    : excluded.split(" OR ").every((range) => !holds(range));
};

const toFakeParams = (raw: ReadonlyArray<unknown> | undefined): FakeSqlParams =>
  (raw ?? []).map((item) =>
    isString(item) || isFiniteNumber(item) || Predicate.isBoolean(item) || item === null
      ? item
      : undefined,
  );

const makeFakeDomainSql = (
  store: Map<string, Map<string, FakeStoredRow>>,
  options: { readonly shouldFailInsert?: () => boolean } = {},
) => {
  const execute = (
    sqlText: string,
    rawParams: ReadonlyArray<unknown> = [],
  ): Effect.Effect<readonly FakeSqlRow[], SqlError.SqlError> =>
    Effect.gen(function* () {
      const params = toFakeParams(rawParams);
      const normalized = sqlText.replace(/\s+/gu, " ").trim();
      const upper = normalized.toUpperCase();

      if (
        upper.startsWith("BEGIN") ||
        upper.startsWith("COMMIT") ||
        upper.startsWith("ROLLBACK") ||
        upper.startsWith("CREATE TABLE") ||
        upper.startsWith("CREATE INDEX") ||
        upper.startsWith("ALTER TABLE") ||
        upper.includes("PG_ADVISORY_XACT_LOCK")
      ) {
        return [];
      }
      if (upper.includes("AS MIGRATED")) {
        return [{ migrated: true }];
      }
      if (upper.includes("TO_REGCLASS(") && upper.includes("AS READY")) {
        return [{ ready: true }];
      }
      if (upper.includes("WHERE KEY = '~ALARM'")) {
        return [];
      }
      if (upper.includes("FROM ALCHEMY_DOMAIN_OBJECTS") && upper.includes("OCTET_LENGTH(VALUE)")) {
        return [];
      }
      if (
        /^SELECT key(?:, value)? FROM alchemy_domain_objects WHERE \(?object =/u.test(normalized)
      ) {
        const rawObj = params[0];
        const objName = isString(rawObj) ? rawObj : "";
        const kv = store.get(objName) ?? new Map<string, FakeStoredRow>();
        const reverse = upper.includes("ORDER BY KEY DESC");
        const limitMatch = /LIMIT \$(\d+)/u.exec(normalized);
        const rawLimit = limitMatch !== null ? params[Number(limitMatch[1]) - 1] : undefined;
        const limit = isFiniteNumber(rawLimit) ? rawLimit : undefined;

        const filtered = [...kv.entries()]
          .filter(([key]) => matchesFakeKeyConditions(normalized, params, key))
          .toSorted(([a], [b]) => (reverse ? compareStringsAsc(b, a) : compareStringsAsc(a, b)))
          .map(([key, row]) => ({ key, value: row.value }));

        return limit === undefined ? filtered : filtered.slice(0, limit);
      }
      if (upper.startsWith("INSERT INTO ALCHEMY_DOMAIN_OBJECTS")) {
        if (options.shouldFailInsert?.() === true) {
          return yield* new SqlError.SqlError({
            reason: new SqlError.ConnectionError({
              cause: new Error("simulated write failure"),
              message: "simulated write failure",
            }),
          });
        }
        for (let idx = 0; idx + 3 < params.length; idx += 4) {
          const rawAt = params[idx];
          const rawKey = params[idx + 1];
          const rawObj = params[idx + 2];
          const rawVal = params[idx + 3];
          const at = isFiniteNumber(rawAt) ? rawAt : null;
          const key = isString(rawKey) ? rawKey : "";
          const objName = isString(rawObj) ? rawObj : "";
          const value = isString(rawVal) ? rawVal : "";
          let kv = store.get(objName);
          if (kv === undefined) {
            kv = new Map();
            store.set(objName, kv);
          }
          kv.set(key, { at, value });
        }

        return [];
      }
      if (upper.startsWith("DELETE FROM ALCHEMY_DOMAIN_OBJECTS")) {
        const rawObj = params[0];
        const objName = isString(rawObj) ? rawObj : "";
        const kv = store.get(objName);
        if (kv !== undefined) {
          for (const keyParam of params.slice(1)) {
            if (isString(keyParam)) {
              kv.delete(keyParam);
            }
          }
        }

        return [];
      }

      return [];
    });

  const unsupported = Effect.fail(
    new SqlError.SqlError({
      reason: new SqlError.ConnectionError({
        cause: new Error("unsupported"),
        message: "unsupported",
      }),
    }),
  );
  const connection: Connection = {
    execute,
    executeRaw: execute,
    executeStream: () => Stream.empty,
    executeUnprepared: execute,
    executeValues: () => unsupported,
    executeValuesUnprepared: () => unsupported,
  };

  return Layer.effect(
    SqlClient.SqlClient,
    SqlClient.make({
      acquirer: Effect.succeed(connection),
      compiler: PgClient.makeCompiler(),
      driver: "pg",
      spanAttributes: [],
    }).pipe(Effect.provide(Reactivity.layer)),
  );
};

const makeFakeRuntime = (
  store: Map<string, Map<string, FakeStoredRow>>,
  options: {
    readonly deltasEnabled?: boolean;
    readonly shouldFailInsert?: () => boolean;
  } = {},
) => {
  const sqlLayer = makeFakeDomainSql(store, options);
  const base = Layer.mergeAll(
    sqlLayer,
    OperationalStoreMemory,
    MailerMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
  );
  const sessions = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(base), Layer.orDie),
    TokenVaultLive.pipe(Layer.provide(base)),
  );
  const infra = Layer.mergeAll(
    base,
    sessions,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, sessions))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    infra,
    externals,
    PealRuntimePostgres.pipe(
      Layer.provide(
        Layer.mergeAll(
          sqlLayer,
          externals,
          Layer.succeed(ViewSnapshotDeltasEnabled, options.deltasEnabled ?? true),
        ),
      ),
    ),
  );
};

describe("PostgresClusterRuntime view delta storage integration (in-memory SQL)", () => {
  it.live(
    "writes delta rows for view updates, reloads cleanly after restart, and recovers cleanly from a failed flush",
    () =>
      Effect.gen(function* () {
        const rows = new Map<string, Map<string, FakeStoredRow>>();
        const wsId = WorkspaceId.make("ws_delta_sim");
        const viewKey = `Peal.WorkspacePostsView/${wsId}`;
        let failWrites = false;

        const runSession = <A, E>(
          body: (
            peal: (typeof PealApi.Client)["Service"],
            headers: Headers.Headers,
          ) => Effect.Effect<A, E>,
        ) =>
          Effect.gen(function* () {
            const auth = yield* AuthService;
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "owner_tok",
              userId: UserId.make("usr_owner"),
              workspaceId: wsId,
            });
            const headers = Headers.fromInput({ authorization: "Bearer owner_tok" });
            const peal = yield* PealApi.Client;

            return yield* body(peal, headers);
          }).pipe(
            Effect.provide(makeFakeRuntime(rows, { shouldFailInsert: () => failWrites })),
            Effect.scoped,
          );

        const makeCreate = (id: string, body: string) =>
          new CreatePost({
            idempotencyKey: `idem_${id}`,
            parts: [{ mediaIds: [], text: body }],
            postId: PostId.make(id),
            targets: [
              {
                platform: "bluesky",
                socialAccountId: SocialAccountId.make("sa_bsky_1"),
                targetId: PostTargetId.make(`tgt_${id}`),
              },
            ],
            workspaceId: wsId,
          });

        const firstRead = yield* runSession((peal, headers) =>
          Effect.gen(function* () {
            // Create 10 posts so base snapshot is large enough that subsequent updates write deltas.
            for (let idx = 0; idx < 10; idx += 1) {
              yield* peal.CreatePost(
                makeCreate(`post_${String(idx)}`, `Body ${String(idx)} `.repeat(15)),
                {
                  consistency: "strong",
                  headers,
                },
              );
            }
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: PostId.make("post_0"),
                revision: 0,
                scheduledAt: DateTime.makeUnsafe(Date.UTC(2027, 4, 1, 10)),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { consistency: "strong", headers },
            );
            yield* peal.UpdatePost(
              new UpdatePost({
                parts: [{ mediaIds: [], text: "Updated post_1 copy" }],
                postId: PostId.make("post_1"),
                targets: [
                  {
                    platform: "bluesky",
                    socialAccountId: SocialAccountId.make("sa_bsky_1"),
                    targetId: PostTargetId.make("tgt_post_1"),
                  },
                ],
                workspaceId: wsId,
              }),
              { consistency: "strong", headers },
            );
            // Ensure an active delta row is present in case the previous write just compacted.
            if ([...(rows.get(viewKey)?.keys() ?? [])].filter(isSnapshotDeltaKey).length === 0) {
              yield* peal.SchedulePost(
                new SchedulePost({
                  postId: PostId.make("post_3"),
                  revision: 0,
                  scheduledAt: DateTime.makeUnsafe(Date.UTC(2027, 4, 3, 10)),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: wsId,
                }),
                { consistency: "strong", headers },
              );
            }

            // Simulate a transient SQL failure during a write: must NOT corrupt in-memory state.
            failWrites = true;
            const failed = yield* peal
              .SchedulePost(
                new SchedulePost({
                  postId: PostId.make("post_2"),
                  revision: 0,
                  scheduledAt: DateTime.makeUnsafe(Date.UTC(2027, 4, 2, 10)),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: wsId,
                }),
                { consistency: "strong", headers },
              )
              .pipe(Effect.exit);
            expect(Exit.isFailure(failed)).toBe(true);
            failWrites = false;

            // After SQL recovers, cache reloads from stored rows and sees exact committed state.
            return yield* peal.WorkspacePosts.get(wsId, { headers });
          }),
        );

        const viewRows = rows.get(viewKey);
        expect(viewRows).toBeDefined();
        const deltaKeys = [...(viewRows?.keys() ?? [])].filter(isSnapshotDeltaKey);
        expect(deltaKeys.length).toBeGreaterThanOrEqual(1);

        // Fresh runtime cold-reloads from the stored base snapshot + delta rows.
        const afterRestart = yield* runSession((peal, headers) =>
          peal.WorkspacePosts.get(wsId, { headers }),
        );

        expect(afterRestart).toEqual(firstRead);
        expect(afterRestart?.posts["post_0"]?.status).toBe("scheduled");
        expect(afterRestart?.posts["post_1"]?.previewText).toBe("Updated post_1 copy");
        expect(afterRestart?.posts["post_2"]?.status).toBe("draft");

        // Stale-generation reset calls storage.delete(["snapshot", ...]): must also remove all snapshot+* rows.
        const viewKv = rows.get(viewKey);
        expect(viewKv).toBeDefined();
        if (viewKv !== undefined) {
          for (const [rowKey, rowVal] of viewKv) {
            if (rowKey === SNAPSHOT_KEY) {
              const decodedBase = yield* decodeJson(rowVal.value);
              const parsedBase = asRecord(decodedBase);
              rowVal.value = yield* encodeJson(setJsonKey(parsedBase, "generation", -1));
            } else if (isSnapshotDeltaKey(rowKey)) {
              const decodedDelta = yield* decodeJson(rowVal.value);
              const parsedDelta = asRecord(decodedDelta);
              const rest = asRecord(parsedDelta["rest"]);
              rowVal.value = yield* encodeJson(
                setJsonKey(parsedDelta, "rest", setJsonKey(rest, "generation", -1)),
              );
            }
          }
        }
        const afterReset = yield* runSession((peal, headers) =>
          Effect.gen(function* () {
            yield* peal.CreatePost(makeCreate("post_fresh", "Fresh after generation reset"), {
              consistency: "strong",
              headers,
            });

            return yield* peal.WorkspacePosts.get(wsId, { headers });
          }),
        );
        expect(Object.keys(afterReset?.posts ?? {})).toEqual(["post_fresh"]);
        const deltaKeysAfterReset = [...(rows.get(viewKey)?.keys() ?? [])].filter(
          isSnapshotDeltaKey,
        );
        expect(deltaKeysAfterReset).toEqual([]);

        // Codec safety (Opus finding 3): with >= 16 entries (activating memoizingViewCodec's
        // per-entry split path), an unknown/dropped field present in stored JSON must be stripped
        // on the next write/compaction rather than preserved by the encode cache.
        yield* runSession((peal, headers) =>
          Effect.gen(function* () {
            for (let idx = 0; idx < 17; idx += 1) {
              yield* peal.CreatePost(
                makeCreate(`codec_${String(idx)}`, `Codec strip test ${String(idx)}`),
                { consistency: "strong", headers },
              );
            }
          }),
        );
        const postCodecBase = rows.get(viewKey)?.get(SNAPSHOT_KEY);
        expect(postCodecBase).toBeDefined();
        if (postCodecBase !== undefined) {
          const decodedRaw = yield* decodeJson(postCodecBase.value);
          const decodedSnap = asRecord(decodedRaw);
          const decodedState = asRecord(decodedSnap["state"]);
          const decodedPosts = asRecord(decodedState["posts"]);
          const decodedPost = asRecord(decodedPosts["post_fresh"]);
          const pollutedPost = setJsonKey(decodedPost, "removedPiiField", "secret-removed-value");
          const pollutedPosts = setJsonKey(decodedPosts, "post_fresh", pollutedPost);
          const pollutedSnap = setJsonKey(
            decodedSnap,
            "state",
            setJsonKey(decodedState, "posts", pollutedPosts),
          );
          postCodecBase.value = yield* encodeJson(pollutedSnap);
        }

        // Running with ViewSnapshotDeltasEnabled=false compacts on write and strips the unknown field.
        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "owner_tok_nodelta",
            userId: UserId.make("usr_owner"),
            workspaceId: wsId,
          });
          const headers = Headers.fromInput({ authorization: "Bearer owner_tok_nodelta" });
          const peal = yield* PealApi.Client;
          yield* peal.CreatePost(makeCreate("post_strip_check", "Triggers re-encode"), {
            consistency: "strong",
            headers,
          });
        }).pipe(Effect.provide(makeFakeRuntime(rows, { deltasEnabled: false })), Effect.scoped);

        const compactedRows = rows.get(viewKey);
        expect([...(compactedRows?.keys() ?? [])].filter(isSnapshotDeltaKey)).toEqual([]);
        expect(compactedRows?.get(SNAPSHOT_KEY)?.value ?? "").not.toContain("secret-removed-value");
        expect(compactedRows?.get(SNAPSHOT_KEY)?.value ?? "").not.toContain("removedPiiField");
      }),
    30_000,
  );
});
