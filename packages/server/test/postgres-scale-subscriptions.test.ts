import { describe, expect, test } from "bun:test";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

describe.skipIf(!postgresUrl)(
  "PostgreSQL 18 live integration: account billing and plan limits",
  () => {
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

          // Pausing takes an account out of every count, and a new sign-in doesn't undo it.
          yield* store.setTokenPaused({
            workspaceId: workspace("full"),
            accountRefId: `social_full_1_${suffix}`,
            paused: true,
          });
          yield* connect("full", "social", 1);
          const active = yield* store.countWorkspaceTokens(workspace("full"), "social");
          expect(active).toBe(1);
          const allowances = yield* store.listAccountAllowances;
          expect(allowances.find((row) => row.workspaceId === workspace("full"))).toEqual({
            activeAccounts: 1,
            freeAllowanceTaken: false,
            pausedAccounts: 1,
            tier: "scale",
            workspaceId: workspace("full"),
          });

          yield* store.setKeptAccounts(workspace("full"), [`social_full_2_${suffix}`]);
          const chosen = yield* store.listWorkspaceTokens(workspace("full"), "social");
          expect(
            chosen
              .filter((token) => token.keepOnDowngrade === true)
              .map((token) => token.accountRefId),
          ).toEqual([`social_full_2_${suffix}`]);
          yield* store.setKeptAccounts(workspace("full"), []);
          const cleared = yield* store.listWorkspaceTokens(workspace("full"), "social");
          expect(cleared.some((token) => token.keepOnDowngrade === true)).toBe(false);
        }).pipe(
          Effect.provide(
            OperationalStorePostgres.pipe(
              Layer.provide(makePostgresWriterLayer(Redacted.make(postgresUrl), 2)),
            ),
          ),
          Effect.scoped,
        ),
      );
    });

    test("counts accounts resumed and connected at the same time one after the other", async () => {
      if (postgresUrl === undefined || postgresUrl.length === 0) {
        return;
      }

      const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;
      const workspaceId = `ws_resume_${suffix}`;
      const id = (index: number) => `social_${String(index)}_${suffix}`;
      const token = (index: number) => ({
        accessTokenCiphertext: "synthetic",
        accountKind: "social" as const,
        accountRefId: id(index),
        expiresAtMs: null,
        externalAccountId: `ext_${String(index)}`,
        handle: "@northstar",
        loginCustomerId: null,
        platform: "bluesky",
        refreshTokenCiphertext: null,
        scopes: "",
        serviceUrl: null,
        workspaceId,
        xAnalyticsOptIn: false,
      });

      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          for (const index of [0, 1, 2, 3, 4]) {
            yield* store.saveEncryptedToken(token(index));
            yield* store.setTokenPaused({
              workspaceId,
              accountRefId: id(index),
              paused: index > 0,
            });
          }

          const outcomes = yield* Effect.all(
            [
              ...[1, 2, 3, 4].map((index) =>
                store.resumeToken({ workspaceId, accountRefId: id(index), maxAccounts: 3 }),
              ),
              ...[5, 6].map((index) =>
                store
                  .connectEncryptedToken(token(index), 3)
                  .pipe(Effect.map((outcome) => outcome._tag === "Connected")),
              ),
            ],
            { concurrency: "unbounded" },
          );
          expect(outcomes.filter(Boolean)).toHaveLength(2);
          const active = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(active).toBe(3);

          // An active account needs no place, and another workspace can't resume this one.
          const alreadyActive = yield* store.resumeToken({
            workspaceId,
            accountRefId: id(0),
            maxAccounts: 0,
          });
          expect(alreadyActive).toBe(true);
          yield* store.setTokenPaused({ workspaceId, accountRefId: id(0), paused: true });
          yield* store.resumeToken({
            workspaceId: `ws_other_${suffix}`,
            accountRefId: id(0),
            maxAccounts: null,
          });
          const kept = yield* store.getEncryptedToken(id(0));
          expect(kept?.paused).toBe(true);
          const unlimited = yield* store.resumeToken({
            workspaceId,
            accountRefId: id(0),
            maxAccounts: null,
          });
          expect(unlimited).toBe(true);
        }).pipe(
          Effect.provide(
            OperationalStorePostgres.pipe(
              Layer.provide(makePostgresWriterLayer(Redacted.make(postgresUrl), 4)),
            ),
          ),
          Effect.scoped,
        ),
      );
    });

    test("remembers a business purchase until it is told otherwise", async () => {
      if (postgresUrl === undefined || postgresUrl.length === 0) {
        return;
      }

      const workspaceId = `ws_business_${String(Date.now())}`;

      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const seen: (boolean | undefined)[] = [];
          for (const boughtAsBusiness of [undefined, true, undefined, false, undefined, true]) {
            // Stripe events and a withdrawal update the row, and only the first event creates it.
            const save = Array.isReadonlyArrayEmpty(seen)
              ? store.upsertWorkspaceBilling
              : store.updateWorkspaceBilling;
            yield* save({
              billingEnabled: true,
              ...(boughtAsBusiness !== undefined ? { boughtAsBusiness } : {}),
              byoXAppConfigured: false,
              stripeCustomerId: null,
              stripeSubscriptionId: null,
              tier: "pro",
              workspaceId,
            });
            const saved = yield* store.getWorkspaceBilling(workspaceId);
            seen.push(saved?.boughtAsBusiness);
          }

          expect(seen).toEqual([false, true, true, false, false, true]);
        }).pipe(
          Effect.provide(
            OperationalStorePostgres.pipe(
              Layer.provide(makePostgresWriterLayer(Redacted.make(postgresUrl), 2)),
            ),
          ),
          Effect.scoped,
        ),
      );
    });

    test("gives the Free allowance to an owner's oldest Free workspace only", async () => {
      if (postgresUrl === undefined || postgresUrl.length === 0) {
        return;
      }

      const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;
      const id = (name: string) => `ws_${name}_${suffix}`;

      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const join = (workspaceId: string, user: string) =>
            store.upsertMembership({
              email: `${user}@example.com`,
              mfaEnabled: false,
              name: user,
              role: "owner",
              userId: `${user}_${suffix}`,
              workspaceId,
            });
          const setTier = (workspaceId: string, tier: "free" | "pro") =>
            store.upsertWorkspaceBilling({
              billingEnabled: true,
              byoXAppConfigured: false,
              stripeCustomerId: null,
              stripeSubscriptionId: null,
              tier,
              workspaceId,
            });
          const taken = Effect.gen(function* () {
            const result: Record<string, boolean | undefined> = {};
            for (const name of ["first", "second", "friend"]) {
              const billing = yield* store.getWorkspaceBilling(id(name));
              result[name] = billing?.freeAllowanceTaken;
            }

            return result;
          });

          yield* join(id("first"), "a");
          yield* join(id("friend"), "b");
          yield* join(id("second"), "a");
          yield* join(id("friend"), "a");
          for (const name of ["first", "second", "friend"]) {
            yield* setTier(id(name), "free");
          }
          const allFree = yield* taken;
          expect(allFree).toEqual({ first: false, friend: false, second: true });

          const member = yield* store.resolveMemberAuthContext(`a_${suffix}`, id("second"));
          expect(member?.billing?.freeAllowanceTaken).toBe(true);

          yield* setTier(id("first"), "pro");
          const upgraded = yield* taken;
          expect(upgraded).toEqual({ first: false, friend: false, second: false });
        }).pipe(
          Effect.provide(
            OperationalStorePostgres.pipe(
              Layer.provide(makePostgresWriterLayer(Redacted.make(postgresUrl), 2)),
            ),
          ),
          Effect.scoped,
        ),
      );
    });
  },
);
