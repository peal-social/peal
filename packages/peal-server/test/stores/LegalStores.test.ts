import * as Domain from "@alchemy.run/domain";
import { assert, describe, layer } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { parseCursor } from "peal-domain-legal/Cursor";
import { HoldIndex, MemoryHoldIndex } from "peal-domain-legal/Hold/HoldIndex";
import type { Connection } from "peal-domain-legal/Journal/Connection";
import { Journal, MemoryJournal } from "peal-domain-legal/Journal/Journal";
import { RequestId } from "peal-domain-legal/Request/Request.id";
import {
  MemoryRequestIndex,
  RequestIndex,
  type RequestRow,
} from "peal-domain-legal/Request/RequestIndex";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  DrizzleHoldIndex,
  DrizzleJournal,
  DrizzleLegalKeyStore,
  DrizzleRequestIndex,
} from "../../src/Legal/DrizzleStores.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite per port, run against memory and Postgres, so the stores the
// legal model's stories use and the server's cannot drift apart. Synthetic
// people and addresses only.

const onPostgres = databaseUrl !== "";
const missing = (available: boolean) => (available ? "" : ` (${databaseMissing})`);
const t = (iso: string) => DateTime.makeUnsafe(iso);
const first = (take: number) => ({ after: Option.none(), take });

const connectionOf = (id: string, at: string, over: Partial<Connection> = {}): Connection => ({
  id,
  at: t(at),
  address: "2001:db8::1",
  protocol: "https",
  signedInWith: "Session",
  keyId: null,
  userId: UserId.make("user-synthetic"),
  impersonatedBy: null,
  workspaceId: null,
  ...over,
});

const journals: ReadonlyArray<readonly [string, Layer.Layer<Journal>, boolean]> = [
  ["memory", MemoryJournal, true],
  ["drizzle", DrizzleJournal(url).pipe(Layer.provide(Migrated)), onPostgres],
];

for (const [name, store, available] of journals) {
  describe.skipIf(!available)(`Journal: ${name}${missing(available)}`, () => {
    layer(store)((it) => {
      it.effect("keeps a connection once by its id, with every field as written", () =>
        Effect.gen(function* () {
          const journal = yield* Journal;
          const userId = UserId.make(`user-${unique()}`);
          const line = connectionOf(`req-${unique()}`, "2026-11-20T10:00:00.123Z", {
            userId,
            address: "203.0.113.7",
            signedInWith: "ApiKey",
            keyId: "key-synthetic-1",
            impersonatedBy: UserId.make("staff-synthetic"),
            workspaceId: WorkspaceId.make(`ws-${unique()}`),
          });
          yield* journal.record(line);
          yield* journal.record({ ...line, address: "198.51.100.1" });
          const page = yield* journal.page(userId, t("2026-11-21T00:00:00Z"), first(10));
          assert.deepStrictEqual(
            page.entries.map((c) => ({ ...c, at: DateTime.formatIso(c.at) })),
            [{ ...line, at: "2026-11-20T10:00:00.123Z" }],
          );
        }),
      );

      it.effect("pages a person's own, newest first, never one past its year", () =>
        Effect.gen(function* () {
          const journal = yield* Journal;
          const userId = UserId.make(`user-${unique()}`);
          const id = unique();
          yield* journal.record(connectionOf(`${id}-old`, "2025-11-19T10:00:00Z", { userId }));
          for (const n of ["a", "b", "c"])
            yield* journal.record(
              connectionOf(`${id}-${n}`, "2026-11-20T10:00:00.500Z", { userId }),
            );
          yield* journal.record(connectionOf(`${id}-other`, "2026-11-20T11:00:00Z"));
          const now = t("2026-11-20T12:00:00Z");
          const one = yield* journal.page(userId, now, first(2));
          assert.deepStrictEqual(
            one.entries.map((c) => c.id),
            [`${id}-c`, `${id}-b`],
          );
          assert.isString(one.cursor);
          const two = yield* journal.page(userId, now, { after: parseCursor(one.cursor), take: 2 });
          assert.deepStrictEqual(
            two.entries.map((c) => c.id),
            [`${id}-a`],
          );
          assert.isNull(two.cursor);
        }),
      );

      it.effect(
        "finds what a request reaches: by person or workspace, in its period, oldest first",
        () =>
          Effect.gen(function* () {
            const journal = yield* Journal;
            const userId = UserId.make(`user-${unique()}`);
            const workspaceId = WorkspaceId.make(`ws-${unique()}`);
            const id = unique();
            yield* journal.record(connectionOf(`${id}-1`, "2026-06-01T10:00:00Z", { userId }));
            yield* journal.record(
              connectionOf(`${id}-2`, "2026-06-02T10:00:00Z", {
                userId: null,
                keyId: "key-1",
                signedInWith: "ApiKey",
                workspaceId,
              }),
            );
            yield* journal.record(connectionOf(`${id}-3`, "2026-06-03T10:00:00Z", { userId }));
            yield* journal.record(connectionOf(`${id}-4`, "2026-06-01T09:00:00Z"));
            const now = t("2026-07-01T00:00:00Z");
            const all = yield* journal.find(
              { userIds: [userId], workspaceIds: [workspaceId], since: Option.none(), until: now },
              now,
            );
            assert.deepStrictEqual(
              all.map((c) => c.id),
              [`${id}-1`, `${id}-2`, `${id}-3`],
            );
            const period = yield* journal.find(
              {
                userIds: [userId],
                workspaceIds: [],
                since: Option.some(t("2026-06-02T00:00:00Z")),
                until: t("2026-06-03T10:00:00Z"),
              },
              now,
            );
            assert.deepStrictEqual(
              period.map((c) => c.id),
              [`${id}-3`],
            );
            const nobody = yield* journal.find(
              { userIds: [], workspaceIds: [], since: Option.none(), until: now },
              now,
            );
            assert.deepStrictEqual(nobody, []);
            // A year on, nothing of it is read, though it is still stored.
            const later = t("2027-06-03T10:00:01Z");
            const expired = yield* journal.find(
              { userIds: [userId], workspaceIds: [], since: Option.none(), until: later },
              later,
            );
            assert.deepStrictEqual(expired, []);
          }),
      );

      it.effect("removes every connection made before an instant, and nothing after", () =>
        Effect.gen(function* () {
          const journal = yield* Journal;
          const userId = UserId.make(`user-${unique()}`);
          const id = unique();
          // Far in the past, so removing before it touches no other test's rows.
          yield* journal.record(connectionOf(`${id}-1`, "1990-01-01T23:59:59.999Z", { userId }));
          yield* journal.record(connectionOf(`${id}-2`, "1990-01-02T00:00:00Z", { userId }));
          yield* journal.removeBefore(t("1990-01-02T00:00:00Z"));
          const page = yield* journal.page(userId, t("1990-06-01T00:00:00Z"), first(10));
          assert.deepStrictEqual(
            page.entries.map((c) => c.id),
            [`${id}-2`],
          );
        }),
      );
    });
  });
}

const holdIndexes: ReadonlyArray<readonly [string, Layer.Layer<HoldIndex>, boolean]> = [
  ["memory", MemoryHoldIndex, true],
  ["drizzle", DrizzleHoldIndex(url).pipe(Layer.provide(Migrated)), onPostgres],
];

for (const [name, store, available] of holdIndexes) {
  describe.skipIf(!available)(`HoldIndex: ${name}${missing(available)}`, () => {
    layer(store)((it) => {
      it.effect(
        "finds holds by address, compared normalized, oldest closing first, or by account",
        () =>
          Effect.gen(function* () {
            const index = yield* HoldIndex;
            const email = `Someone.${unique()}@Example.com`;
            const first = UserId.make(`user-${unique()}`);
            const second = UserId.make(`user-${unique()}`);
            yield* index.put({ userId: second, email, closedAt: t("2026-03-01T00:00:00Z") });
            yield* index.put({
              userId: first,
              email: ` ${email.toUpperCase()} `,
              closedAt: t("2026-01-01T00:00:00Z"),
            });
            const byEmail = yield* index.find({ email: email.toLowerCase() });
            assert.deepStrictEqual(
              byEmail.map((row) => row.userId),
              [first, second],
            );
            assert.strictEqual(byEmail[0]?.email, email.toLowerCase());
            const byAccount = yield* index.find({ userId: second });
            assert.deepStrictEqual(
              byAccount.map((row) => ({ ...row, closedAt: DateTime.formatIso(row.closedAt) })),
              [
                {
                  userId: second,
                  email: email.toLowerCase(),
                  closedAt: "2026-03-01T00:00:00.000Z",
                },
              ],
            );
          }),
      );

      it.effect("replaces an account's row, and removes it", () =>
        Effect.gen(function* () {
          const index = yield* HoldIndex;
          const userId = UserId.make(`user-${unique()}`);
          yield* index.put({
            userId,
            email: `a-${unique()}@example.com`,
            closedAt: t("2026-01-01T00:00:00Z"),
          });
          const email = `b-${unique()}@example.com`;
          yield* index.put({ userId, email, closedAt: t("2026-02-01T00:00:00Z") });
          assert.deepStrictEqual(
            (yield* index.find({ userId })).map((row) => row.email),
            [email],
          );
          yield* index.remove(userId);
          const byUser = yield* index.find({ userId });
          assert.deepStrictEqual(byUser, []);
          const byEmail = yield* index.find({ email });
          assert.deepStrictEqual(byEmail, []);
        }),
      );
    });
  });
}

const requestIndexes: ReadonlyArray<readonly [string, Layer.Layer<RequestIndex>, boolean]> = [
  ["memory", MemoryRequestIndex, true],
  ["drizzle", DrizzleRequestIndex(url).pipe(Layer.provide(Migrated)), onPostgres],
];

const requestOf = (
  requestId: string,
  answeredAt: string,
  over: Partial<RequestRow> = {},
): RequestRow => ({
  requestId: RequestId.make(requestId),
  answeredAt: t(answeredAt),
  staffId: "staff-synthetic",
  authority: "Synthetic court",
  reference: "REF-synthetic-1",
  legalBasis: "Synthetic article",
  subject: { email: "someone@example.com" },
  covers: ["identity", "connections"],
  since: null,
  until: null,
  accounts: null,
  connections: null,
  ...over,
});

for (const [name, store, available] of requestIndexes) {
  describe.skipIf(!available)(`RequestIndex: ${name}${missing(available)}`, () => {
    layer(store)((it) => {
      it.effect("keeps an answer's record once, counts it, and removes it", () =>
        Effect.gen(function* () {
          const index = yield* RequestIndex;
          // Far in the future, so it is the first row of the newest-first list.
          const row = requestOf(`req-${unique()}`, `2999-01-01T00:00:00.123Z`, {
            subject: { workspaceId: WorkspaceId.make("ws-synthetic") },
            since: t("2998-01-01T00:00:00Z"),
            until: t("2998-12-31T00:00:00Z"),
          });
          yield* index.put(row);
          yield* index.put({ ...row, authority: "Another" });
          yield* index.count(row.requestId, { accounts: 2, connections: null });
          const page = yield* index.page(first(1));
          const formatted = (r: RequestRow) => ({
            ...r,
            answeredAt: DateTime.formatIso(r.answeredAt),
            since: r.since === null ? null : DateTime.formatIso(r.since),
            until: r.until === null ? null : DateTime.formatIso(r.until),
          });
          assert.deepStrictEqual(page.entries.map(formatted), [
            formatted({ ...row, accounts: 2, connections: null }),
          ]);
          yield* index.remove(row.requestId);
          assert.notStrictEqual((yield* index.page(first(1))).entries[0]?.requestId, row.requestId);
        }),
      );

      it.effect("pages newest first, answers of one instant by id", () =>
        Effect.gen(function* () {
          const index = yield* RequestIndex;
          const id = unique();
          // Further in the future than the other test's, and removed at the end.
          for (const n of ["a", "b", "c"])
            yield* index.put(requestOf(`${id}-${n}`, "3000-01-01T00:00:00.500Z"));
          const one = yield* index.page(first(2));
          assert.deepStrictEqual(
            one.entries.map((r) => r.requestId),
            [`${id}-c`, `${id}-b`],
          );
          const two = yield* index.page({ after: parseCursor(one.cursor), take: 1 });
          assert.deepStrictEqual(
            two.entries.map((r) => r.requestId),
            [`${id}-a`],
          );
          for (const n of ["a", "b", "c"]) yield* index.remove(RequestId.make(`${id}-${n}`));
        }),
      );
    });
  });
}

const keyStores: ReadonlyArray<readonly [string, Layer.Layer<Domain.KeyStore>, boolean]> = [
  ["memory", Domain.MemoryKeyStore, true],
  ["drizzle", DrizzleLegalKeyStore(url).pipe(Layer.provide(Migrated)), onPostgres],
];

for (const [name, store, available] of keyStores) {
  describe.skipIf(!available)(`the legal Vault's key store: ${name}${missing(available)}`, () => {
    layer(store)((it) => {
      it.effect("keeps the first key stored for a subject, and deletes it for good", () =>
        Effect.gen(function* () {
          const keys = yield* Domain.KeyStore;
          const subject = `legal-hold.user-${unique()}.identity`;
          const initial = yield* keys.get(subject);
          assert.isTrue(Option.isNone(initial));
          const created = yield* keys.create(subject, "synthetic-key-1");
          assert.strictEqual(created, "synthetic-key-1");
          const kept = yield* keys.create(subject, "synthetic-key-2");
          assert.strictEqual(kept, "synthetic-key-1");
          const stored = yield* keys.get(subject);
          assert.deepStrictEqual(stored, Option.some("synthetic-key-1"));
          yield* keys.delete(subject);
          yield* keys.delete(subject);
          const afterDelete = yield* keys.get(subject);
          assert.isTrue(Option.isNone(afterDelete));
        }).pipe(Effect.provide(RuntimeContext.phantom)),
      );
    });
  });
}
