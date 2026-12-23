import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

describe.skipIf(!postgresUrl)("PostgreSQL 18 live integration: Scale account billing", () => {
  test("counts social accounts per live Scale subscription and leaves everything else out", async () => {
    if (postgresUrl === undefined || postgresUrl.length === 0) {
      return;
    }

    const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;
    const workspace = (name: string) => `ws_${name}_${suffix}`;

    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const subscribe = (name: string, tier: "agency" | "scale", subscribed = true) =>
          store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            stripeCustomerId: `cus_${suffix}`,
            stripeSubscriptionId: subscribed ? `sub_${name}_${suffix}` : null,
            tier,
            workspaceId: workspace(name),
          });
        const connect = (name: string, accountKind: "ad" | "social", index: number) =>
          store.saveEncryptedToken({
            accessTokenCiphertext: "synthetic",
            accountKind,
            accountRefId: `${accountKind}_${name}_${String(index)}_${suffix}`,
            expiresAtMs: null,
            externalAccountId: `ext_${String(index)}`,
            handle: "@northstar",
            loginCustomerId: null,
            platform: accountKind === "ad" ? "meta" : "bluesky",
            refreshTokenCiphertext: null,
            scopes: "",
            serviceUrl: null,
            workspaceId: workspace(name),
            xAnalyticsOptIn: false,
          });

        yield* subscribe("full", "scale");
        yield* subscribe("empty", "scale");
        yield* subscribe("unsubscribed", "scale", false);
        yield* subscribe("agency", "agency");
        yield* connect("full", "social", 1);
        yield* connect("full", "social", 2);
        yield* connect("full", "ad", 1);
        yield* connect("agency", "social", 1);

        const rows = yield* store.listScaleSubscriptions;
        const counts = rows
          .filter((row) => row.workspaceId.endsWith(suffix))
          .map((row) => [row.workspaceId, row.connectedAccounts] as const);

        expect(Object.fromEntries(counts)).toEqual({
          [workspace("empty")]: 0,
          [workspace("full")]: 2,
        });
      }).pipe(
        Effect.provide(
          OperationalStorePostgres.pipe(
            Layer.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 2)),
          ),
        ),
        Effect.scoped,
      ),
    );
  });
});
