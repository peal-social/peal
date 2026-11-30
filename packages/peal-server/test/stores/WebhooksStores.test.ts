import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryIndex, parseCursor, type Row } from "peal-domain-webhooks/Delivery/DeliveryIndex";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { DrizzleDeliveryIndex, DrizzleSecretRows, DrizzleSendCounts } from "../../src/Webhooks/DrizzleStores.ts";
import { SecretRows } from "../../src/Webhooks/SecretRows.ts";
import { SendCounts } from "../../src/Webhooks/SendCounts.ts";
import { WebhooksMemoryStores, type WebhooksStores } from "../../src/Webhooks/Stores.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite per port, each run against every implementation. Synthetic
// ids and sealed values only: nothing here is a real secret.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<WebhooksStores>, boolean]> = [
  ["memory", WebhooksMemoryStores, true],
  [
    "drizzle",
    Layer.mergeAll(DrizzleDeliveryIndex(url), DrizzleSecretRows(url), DrizzleSendCounts(url)).pipe(Layer.provide(Migrated)),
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
const noFilter = { endpointId: Option.none(), type: Option.none(), status: Option.none(), resourceId: Option.none() };

for (const [name, stores, available] of implementations) {
  describe.skipIf(!available)(`webhooks stores: ${name}${available ? "" : ` (${databaseMissing})`}`, () => {
    layer(stores)((it) => {
      it.effect("keeps a delivery once, applies each change once and in order, and forgets it", () =>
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
          const pending = { _tag: "Pending" as const, nextAttemptAt: DateTime.makeUnsafe("2026-11-30T09:00:06Z"), retryInMillis: 5000 };
          yield* index.apply(row.deliveryId, 2, { _tag: "Attempted", attempt, status: pending });
          // A replay of the same event, and an older one, change nothing.
          yield* index.apply(row.deliveryId, 2, { _tag: "Attempted", attempt, status: pending });
          yield* index.apply(row.deliveryId, 1, { _tag: "Abandoned", at, reason: "notConfigured" });
          const page = yield* index.page(ws, noFilter, first(10));
          assert.deepStrictEqual(page.entries, [
            { ...row, attempts: [attempt], status: "pending", nextAttemptAt: pending.nextAttemptAt },
          ]);
          yield* index.apply(row.deliveryId, 3, { _tag: "Resent", run: 2 });
          const resent = yield* index.page(ws, noFilter, first(10));
          assert.strictEqual(resent.entries[0]?.run, 2);
          assert.deepStrictEqual(yield* index.ofWorkspace(ws), [{ deliveryId: row.deliveryId, eventId: row.eventId }]);
          yield* index.remove([row.deliveryId]);
          assert.deepStrictEqual((yield* index.page(ws, noFilter, first(10))).entries, []);
        }),
      );

      it.effect("pages a workspace's deliveries newest first, filtered, by cursor", () =>
        Effect.gen(function* () {
          const index = yield* DeliveryIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const old = rowOf(ws, "2026-11-28T10:00:00Z", { status: "failed", reason: "exhausted" });
          const mid = rowOf(ws, "2026-11-29T10:00:00Z", { resourceId: "post-2" });
          const recent = rowOf(ws, "2026-11-30T10:00:00Z", { status: "succeeded", type: "media.ready" });
          for (const [seq, row] of [old, mid, recent, rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-30T11:00:00Z")].entries()) {
            yield* index.create(row, seq + 1);
          }
          const one = yield* index.page(ws, noFilter, first(2));
          assert.deepStrictEqual(one.entries.map((row) => row.deliveryId), [recent.deliveryId, mid.deliveryId]);
          const two = yield* index.page(ws, noFilter, { after: parseCursor(one.cursor), take: 2 });
          assert.deepStrictEqual(two.entries.map((row) => row.deliveryId), [old.deliveryId]);
          assert.isNull(two.cursor);
          const failed = yield* index.page(ws, { ...noFilter, status: Option.some("failed") }, first(10));
          assert.deepStrictEqual(failed.entries.map((row) => row.deliveryId), [old.deliveryId]);
          const media = yield* index.page(ws, { ...noFilter, type: Option.some("media.ready") }, first(10));
          assert.deepStrictEqual(media.entries.map((row) => row.deliveryId), [recent.deliveryId]);
          const aboutPost2 = yield* index.page(ws, { ...noFilter, resourceId: Option.some("post-2") }, first(10));
          assert.deepStrictEqual(aboutPost2.entries.map((row) => row.deliveryId), [mid.deliveryId]);
          const ofEndpoint = yield* index.page(ws, { ...noFilter, endpointId: Option.some(old.endpointId) }, first(10));
          assert.deepStrictEqual(ofEndpoint.entries.map((row) => row.deliveryId), [old.deliveryId]);
        }),
      );

      it.effect("keeps secrets and header sets until recorded, then only what the endpoint holds", () =>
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
            createdAt: at(createdAt),
          });
          const [s1, s2, s3] = [`s-${unique()}`, `s-${unique()}`, `s-${unique()}`];
          yield* rows.putSecret(secret(s1, "2026-11-30T09:00:00Z"));
          yield* rows.record(endpointId, { secretIds: [s1] });
          yield* rows.putSecret(secret(s2, "2026-11-30T10:00:00Z"));
          yield* rows.putSecret(secret(s3, "2026-11-30T11:00:00Z"));
          // s3 was drawn for a command that was refused.
          yield* rows.abandon({ secretIds: [s3], setIds: [] });
          yield* rows.record(endpointId, { secretIds: [s2, s1] });
          const kept = yield* rows.secretsOf(endpointId);
          assert.deepStrictEqual(
            kept.map((row) => [row.secretId, row.recorded]),
            [
              [s1, true],
              [s2, true],
            ],
          );
          yield* rows.record(endpointId, { secretIds: [s2] });
          assert.deepStrictEqual((yield* rows.secretsOf(endpointId)).map((row) => row.secretId), [s2]);
          assert.isTrue(Option.isSome(yield* rows.secret(s2)));

          const header = (setId: string, position: number, name: string, createdAt: string) => ({
            setId,
            position,
            endpointId,
            name,
            origin: "https://receiver.example",
            sealed: `k1.synthetic.${setId}.${position}`,
            keyId: "k1",
            recorded: false,
            createdAt: at(createdAt),
          });
          const [h1, h2] = [`h-${unique()}`, `h-${unique()}`];
          yield* rows.putHeaders([header(h1, 0, "X-Token", "2026-11-30T09:00:00Z"), header(h1, 1, "X-Team", "2026-11-30T09:00:00Z")]);
          assert.deepStrictEqual(yield* rows.currentSet(endpointId), []);
          yield* rows.record(endpointId, { setId: h1 });
          assert.deepStrictEqual((yield* rows.currentSet(endpointId)).map((row) => row.name), ["X-Token", "X-Team"]);
          yield* rows.putHeaders([header(h2, 0, "X-Token", "2026-11-30T10:00:00Z")]);
          yield* rows.record(endpointId, { setId: h2 });
          assert.deepStrictEqual(yield* rows.headers(h1), []);
          assert.deepStrictEqual((yield* rows.headers(h2)).map((row) => [row.name, row.recorded]), [["X-Token", true]]);
          yield* rows.record(endpointId, { setId: null });
          assert.deepStrictEqual(yield* rows.currentSet(endpointId), []);

          // What no endpoint recorded is swept; the rest stays until discarded.
          const stray = `s-${unique()}`;
          yield* rows.putSecret(secret(stray, "2026-11-30T08:00:00Z"));
          yield* rows.sweep(at("2026-11-30T08:30:00Z"));
          assert.isTrue(Option.isNone(yield* rows.secret(stray)));
          assert.isTrue(Option.isSome(yield* rows.secret(s2)));
          yield* rows.discard(endpointId);
          assert.deepStrictEqual(yield* rows.secretsOf(endpointId), []);
        }),
      );

      it.effect("counts sends per workspace, kind and hour, whole or not at all, and gives back", () =>
        Effect.gen(function* () {
          const counts = yield* SendCounts;
          const workspaceId = `ws-${unique()}`;
          const hour = new Date("2026-11-30T09:00:00Z");
          const forgetBefore = new Date("2026-11-29T09:00:00Z");
          const take = (count: number, kind: "single" | "bulk" = "single", at = hour) =>
            counts.take({ workspaceId, kind, hour: at, count, allowed: 3, forgetBefore });
          assert.isTrue(yield* take(2));
          assert.isFalse(yield* take(2));
          assert.isTrue(yield* take(1));
          assert.isFalse(yield* take(1));
          // Another kind and another hour have their own counts.
          assert.isTrue(yield* take(3, "bulk"));
          assert.isTrue(yield* take(3, "single", new Date("2026-11-30T10:00:00Z")));
          assert.isFalse(yield* take(4, "single", new Date("2026-11-30T11:00:00Z")));
          yield* counts.giveBack({ workspaceId, kind: "single", hour, count: 1 });
          assert.isTrue(yield* take(1));
          assert.isFalse(yield* take(1));
        }),
      );
    });
  });
}
