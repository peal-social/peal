import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { DeliveryIndex, parseCursor, type Row } from "peal-domain-webhooks/Delivery/DeliveryIndex";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import {
  DrizzleDeliveryIndex,
  DrizzleSecretRows,
  DrizzleSendCounts,
} from "../../src/Webhooks/DrizzleStores.ts";
import { SecretRows } from "../../src/Webhooks/SecretRows.ts";
import { SendCounts } from "../../src/Webhooks/SendCounts.ts";
import { WebhooksMemoryStores, type WebhooksStores } from "../../src/Webhooks/Stores.ts";
import { byText } from "../order.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite per port, each run against every implementation. Synthetic
// ids and sealed values only: nothing here is a real secret.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<WebhooksStores>, boolean]> = [
  ["memory", WebhooksMemoryStores, true],
  [
    "drizzle",
    Layer.mergeAll(DrizzleDeliveryIndex(url), DrizzleSecretRows(url), DrizzleSendCounts(url)).pipe(
      Layer.provide(Migrated),
    ),
    databaseUrl !== "",
  ],
];

const rowOf = (workspaceId: WorkspaceId, at: string, over: Partial<Row> = {}): Row => {
  const eventId = EventId.make(`Post/post-${unique()}:1`);
  const endpointId = EndpointId.make(`ep-${unique()}`);
  return {
    deliveryId: DeliveryId.make(`${eventId}~${endpointId}`),
    workspaceId,
    endpointId,
    eventId,
    type: "post.published",
    resourceId: "post-1",
    createdAt: DateTime.makeUnsafe(at),
    run: 1,
    status: "pending",
    reason: null,
    nextAttemptAt: null,
    attempts: [],
    ...over,
  };
};
const first = (take: number) => ({ after: Option.none(), take });
const noFilter = {
  endpointId: Option.none(),
  type: Option.none(),
  status: Option.none(),
  resourceId: Option.none(),
};

for (const [name, stores, available] of implementations) {
  describe.skipIf(!available)(
    `webhooks stores: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(stores)((it) => {
        it.effect(
          "keeps a delivery once, applies each change once and in order, and forgets it",
          () =>
            Effect.gen(function* () {
              const index = yield* DeliveryIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const row = rowOf(ws, "2026-11-30T09:00:00.250Z");
              yield* index.create(row, 1);
              yield* index.create({ ...row, status: "failed" }, 1);
              const at = DateTime.makeUnsafe("2026-11-30T09:00:01Z");
              const attempt = {
                run: 1,
                number: 1,
                at,
                durationMs: 30,
                outcome: { _tag: "Answered" as const, status: 500, excerpt: "Synthetic refusal" },
              };
              const pending = {
                _tag: "Pending" as const,
                nextAttemptAt: DateTime.makeUnsafe("2026-11-30T09:00:06Z"),
                retryInMillis: 5000,
              };
              yield* index.apply(row.deliveryId, 2, {
                _tag: "Attempted",
                attempt,
                status: pending,
              });
              // A replay of the same event, and an older one, change nothing.
              yield* index.apply(row.deliveryId, 2, {
                _tag: "Attempted",
                attempt,
                status: pending,
              });
              yield* index.apply(row.deliveryId, 1, {
                _tag: "Abandoned",
                at,
                reason: "notConfigured",
              });
              const page = yield* index.page(ws, noFilter, first(10));
              assert.deepStrictEqual(page.entries, [
                {
                  ...row,
                  attempts: [attempt],
                  status: "pending",
                  nextAttemptAt: pending.nextAttemptAt,
                },
              ]);
              yield* index.apply(row.deliveryId, 3, { _tag: "Resent", run: 2 });
              const resent = yield* index.page(ws, noFilter, first(10));
              assert.strictEqual(resent.entries[0]?.run, 2);
              const workspaceDeliveries = yield* index.ofWorkspace(ws);
              assert.deepStrictEqual(workspaceDeliveries, [
                { deliveryId: row.deliveryId, eventId: row.eventId },
              ]);
              yield* index.remove([row.deliveryId]);
              assert.deepStrictEqual((yield* index.page(ws, noFilter, first(10))).entries, []);
            }),
        );

        it.effect("pages a workspace's deliveries newest first, filtered, by cursor", () =>
          Effect.gen(function* () {
            const index = yield* DeliveryIndex;
            const ws = WorkspaceId.make(`ws-${unique()}`);
            const old = rowOf(ws, "2026-11-28T10:00:00Z", {
              status: "failed",
              reason: "exhausted",
            });
            const mid = rowOf(ws, "2026-11-29T10:00:00Z", { resourceId: "post-2" });
            const recent = rowOf(ws, "2026-11-30T10:00:00Z", {
              status: "succeeded",
              type: "media.ready",
            });
            for (const [seq, row] of [
              old,
              mid,
              recent,
              rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-30T11:00:00Z"),
            ].entries()) {
              yield* index.create(row, seq + 1);
            }
            const one = yield* index.page(ws, noFilter, first(2));
            assert.deepStrictEqual(
              one.entries.map((row) => row.deliveryId),
              [recent.deliveryId, mid.deliveryId],
            );
            const two = yield* index.page(ws, noFilter, {
              after: parseCursor(one.cursor),
              take: 2,
            });
            assert.deepStrictEqual(
              two.entries.map((row) => row.deliveryId),
              [old.deliveryId],
            );
            assert.isNull(two.cursor);
            const failed = yield* index.page(
              ws,
              { ...noFilter, status: Option.some("failed") },
              first(10),
            );
            assert.deepStrictEqual(
              failed.entries.map((row) => row.deliveryId),
              [old.deliveryId],
            );
            const media = yield* index.page(
              ws,
              { ...noFilter, type: Option.some("media.ready") },
              first(10),
            );
            assert.deepStrictEqual(
              media.entries.map((row) => row.deliveryId),
              [recent.deliveryId],
            );
            const aboutPost2 = yield* index.page(
              ws,
              { ...noFilter, resourceId: Option.some("post-2") },
              first(10),
            );
            assert.deepStrictEqual(
              aboutPost2.entries.map((row) => row.deliveryId),
              [mid.deliveryId],
            );
            const ofEndpoint = yield* index.page(
              ws,
              { ...noFilter, endpointId: Option.some(old.endpointId) },
              first(10),
            );
            assert.deepStrictEqual(
              ofEndpoint.entries.map((row) => row.deliveryId),
              [old.deliveryId],
            );
          }),
        );

        it.effect(
          "keeps secrets and header sets until recorded, then only what the endpoint holds",
          () =>
            Effect.gen(function* () {
              const rows = yield* SecretRows;
              const endpointId = `ep-${unique()}`;
              const at = (iso: string) => new Date(iso);
              const secret = (secretId: string, createdAt: string) => ({
                secretId,
                endpointId,
                sealed: `k1.synthetic.${secretId}`,
                keyId: "k1",
                recorded: false,
                version: null,
                createdAt: at(createdAt),
              });
              const [s1, s2, s3] = [`s-${unique()}`, `s-${unique()}`, `s-${unique()}`];
              yield* rows.putSecret(secret(s1, "2026-11-30T09:00:00Z"));
              yield* rows.record(endpointId, { secretIds: [s1] }, 1);
              yield* rows.putSecret(secret(s2, "2026-11-30T10:00:00Z"));
              yield* rows.putSecret(secret(s3, "2026-11-30T11:00:00Z"));
              // s3 was drawn for a command the model refused.
              yield* rows.abandon({ secretIds: [s3], setIds: [] });
              // Abandoning never takes a row something recorded.
              yield* rows.abandon({ secretIds: [s1], setIds: [] });
              yield* rows.record(endpointId, { secretIds: [s2, s1] }, 2);
              const kept = yield* rows.secretsOf(endpointId);
              assert.deepStrictEqual(
                kept.map((row) => [row.secretId, row.recorded, row.version]),
                [
                  [s1, true, 2],
                  [s2, true, 2],
                ],
              );
              yield* rows.record(endpointId, { secretIds: [s2] }, 3);
              assert.deepStrictEqual(
                (yield* rows.secretsOf(endpointId)).map((row) => row.secretId),
                [s2],
              );
              const secretRow = yield* rows.secret(s2);
              assert.isTrue(Option.isSome(secretRow));

              const header = (
                setId: string,
                position: number,
                name: string,
                createdAt: string,
              ) => ({
                setId,
                position,
                endpointId,
                name,
                origin: "https://receiver.example",
                sealed: `k1.synthetic.${setId}.${position}`,
                keyId: "k1",
                recorded: false,
                version: null,
                createdAt: at(createdAt),
              });
              const [h1, h2] = [`h-${unique()}`, `h-${unique()}`];
              yield* rows.putHeaders([
                header(h1, 0, "X-Token", "2026-11-30T09:00:00Z"),
                header(h1, 1, "X-Team", "2026-11-30T09:00:00Z"),
              ]);
              yield* rows.record(endpointId, { setId: h1 }, 4);
              assert.deepStrictEqual(
                (yield* rows.headers(h1)).map((row) => [row.name, row.recorded, row.version]),
                [
                  ["X-Token", true, 4],
                  ["X-Team", true, 4],
                ],
              );
              yield* rows.putHeaders([header(h2, 0, "X-Token", "2026-11-30T10:00:00Z")]);
              yield* rows.record(endpointId, { setId: h2 }, 5);
              // The set a newer version replaced goes at once.
              const replacedHeaders = yield* rows.headers(h1);
              assert.deepStrictEqual(replacedHeaders, []);
              assert.deepStrictEqual(
                (yield* rows.headers(h2)).map((row) => [row.name, row.recorded]),
                [["X-Token", true]],
              );
              yield* rows.record(endpointId, { setId: null }, 6);
              const clearedHeaders = yield* rows.headers(h2);
              assert.deepStrictEqual(clearedHeaders, []);
              yield* rows.discard(endpointId);
              const remainingSecrets = yield* rows.secretsOf(endpointId);
              assert.deepStrictEqual(remainingSecrets, []);
            }),
        );

        it.effect(
          "records overlapping commands in any order without losing what the newer one holds",
          () =>
            Effect.gen(function* () {
              const rows = yield* SecretRows;
              const endpointId = `ep-${unique()}`;
              const secret = (secretId: string) => ({
                secretId,
                endpointId,
                sealed: `k1.synthetic.${secretId}`,
                keyId: "k1",
                recorded: false,
                version: null,
                createdAt: new Date("2026-11-30T09:00:00Z"),
              });
              const [s0, a, b] = [`s-${unique()}`, `s-${unique()}`, `s-${unique()}`];
              yield* rows.putSecret(secret(s0));
              yield* rows.record(endpointId, { secretIds: [s0] }, 1);
              // Two rotations draw at once: the model takes a at version 2, then b at 3.
              yield* rows.putSecret(secret(a));
              yield* rows.putSecret(secret(b));
              // The later one records first: a, not yet recorded, stays.
              yield* rows.record(endpointId, { secretIds: [b, a, s0] }, 3);
              // The earlier one records last: it deletes nothing the newer version holds.
              yield* rows.record(endpointId, { secretIds: [a, s0] }, 2);
              assert.deepStrictEqual(
                (yield* rows.secretsOf(endpointId))
                  .map((row) => [row.secretId, row.recorded, row.version])
                  .toSorted(byText),
                [
                  [a, true, 3],
                  [b, true, 3],
                  [s0, true, 3],
                ].toSorted(byText),
              );
              // A row drawn and not yet recorded is never deleted by a record: its command may still go through.
              const pending = `s-${unique()}`;
              yield* rows.putSecret(secret(pending));
              yield* rows.record(endpointId, { secretIds: [b] }, 4);
              assert.deepStrictEqual(
                (yield* rows.secretsOf(endpointId)).map((row) => row.secretId).toSorted(),
                [b, pending].toSorted(),
              );
              yield* rows.discard(endpointId);
            }),
        );

        it.effect(
          "a row recorded before versions were kept goes with the first versioned record that does not keep it",
          () =>
            Effect.gen(function* () {
              const rows = yield* SecretRows;
              const endpointId = `ep-${unique()}`;
              const row = (secretId: string) => ({
                secretId,
                endpointId,
                sealed: `k1.synthetic.${secretId}`,
                keyId: "k1",
                // As the rows before the migration: recorded, at no version.
                recorded: true,
                version: null,
                createdAt: new Date("2026-11-30T09:00:00Z"),
              });
              const [old, held] = [`s-${unique()}`, `s-${unique()}`];
              yield* rows.putSecret(row(old));
              yield* rows.putSecret(row(held));
              yield* rows.putHeaders([
                {
                  setId: `h-${unique()}`,
                  position: 0,
                  endpointId,
                  name: "X-Token",
                  origin: "https://receiver.example",
                  sealed: "k1.synthetic.header",
                  keyId: "k1",
                  recorded: true,
                  version: null,
                  createdAt: new Date("2026-11-30T09:00:00Z"),
                },
              ]);
              yield* rows.record(endpointId, { secretIds: [held] }, 7);
              assert.deepStrictEqual(
                (yield* rows.secretsOf(endpointId)).map((each) => [each.secretId, each.version]),
                [[held, 7]],
              );
              // Recording secrets leaves the header sets alone; recording none takes them.
              assert.isTrue(
                (yield* rows.unsettled(new Date("2026-12-30T00:00:00Z"), 1000)).includes(
                  endpointId,
                ),
              );
              yield* rows.record(endpointId, { setId: null }, 7);
              assert.isFalse(
                (yield* rows.unsettled(new Date("2026-12-30T00:00:00Z"), 1000)).includes(
                  endpointId,
                ),
              );
              yield* rows.discard(endpointId);
            }),
        );

        it.effect(
          "names the endpoints with unversioned rows older than a time, and drops only their unrecorded ones",
          () =>
            Effect.gen(function* () {
              const rows = yield* SecretRows;
              const [stale, fresh] = [`ep-${unique()}`, `ep-${unique()}`];
              const secret = (
                endpointId: string,
                secretId: string,
                createdAt: string,
                recorded = false,
                version: number | null = null,
              ) => ({
                secretId,
                endpointId,
                sealed: `k1.synthetic.${secretId}`,
                keyId: "k1",
                recorded,
                version,
                createdAt: new Date(createdAt),
              });
              const [drawn, kept, young] = [`s-${unique()}`, `s-${unique()}`, `s-${unique()}`];
              yield* rows.putSecret(secret(stale, drawn, "2026-11-30T08:00:00Z"));
              yield* rows.putSecret(secret(stale, kept, "2026-11-30T08:00:00Z", true, 1));
              yield* rows.putSecret(secret(fresh, young, "2026-11-30T09:00:00Z"));
              const before = new Date("2026-11-30T08:30:00Z");
              const named = yield* rows.unsettled(before, 1000);
              assert.isTrue(named.includes(stale));
              assert.isFalse(named.includes(fresh));
              yield* rows.dropUnrecorded(stale, before);
              yield* rows.dropUnrecorded(fresh, before);
              assert.deepStrictEqual(
                (yield* rows.secretsOf(stale)).map((row) => row.secretId),
                [kept],
              );
              assert.deepStrictEqual(
                (yield* rows.secretsOf(fresh)).map((row) => row.secretId),
                [young],
              );
              assert.isFalse((yield* rows.unsettled(before, 1000)).includes(stale));
              yield* rows.discard(stale);
              yield* rows.discard(fresh);
            }),
        );
        it.effect(
          "counts sends per workspace, kind and hour, whole or not at all, and gives back",
          () =>
            Effect.gen(function* () {
              const counts = yield* SendCounts;
              const workspaceId = `ws-${unique()}`;
              const hour = new Date("2026-11-30T09:00:00Z");
              const forgetBefore = new Date("2026-11-29T09:00:00Z");
              const take = (count: number, kind: "single" | "bulk" = "single", at = hour) =>
                counts.take({ workspaceId, kind, hour: at, count, allowed: 3, forgetBefore });
              const firstTwo = yield* take(2);
              assert.isTrue(firstTwo);
              const exceededTwo = yield* take(2);
              assert.isFalse(exceededTwo);
              const thirdUnit = yield* take(1);
              assert.isTrue(thirdUnit);
              const fourthUnit = yield* take(1);
              assert.isFalse(fourthUnit);
              // Another kind and another hour have their own counts.
              const bulkQuota = yield* take(3, "bulk");
              assert.isTrue(bulkQuota);
              const nextHour = yield* take(3, "single", new Date("2026-11-30T10:00:00Z"));
              assert.isTrue(nextHour);
              const overNextHour = yield* take(4, "single", new Date("2026-11-30T11:00:00Z"));
              assert.isFalse(overNextHour);
              yield* counts.giveBack({ workspaceId, kind: "single", hour, count: 1 });
              const reclaimed = yield* take(1);
              assert.isTrue(reclaimed);
              const afterReclaimed = yield* take(1);
              assert.isFalse(afterReclaimed);
            }),
        );
      });
    },
  );
}
