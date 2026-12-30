import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { mailAllowanceKey } from "../src/db/MailAllowanceKeys.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { randomTokenHex } from "../src/http/HttpHelpers.ts";
import type { OwnerMailSort } from "../src/mail/UserMail.ts";
import {
  freeDailyMailLimit,
  paidDailyMailLimit,
  recipientDailyMailLimit,
  sendMailOnce,
  takeOwnerMail,
  takeUserMail,
  takeVerificationMail,
} from "../src/mail/UserMail.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const DAY_MS = 86_400_000;
const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

const postgresLayer = () => {
  const sql = makePostgresSqlLayer(Redacted.make(postgresUrl), 8);
  return OperationalStorePostgres.pipe(Layer.provideMerge(sql));
};

const expectValue = <A, E, R>(effect: Effect.Effect<A, E, R>, expected: A) =>
  Effect.map(effect, (actual) => {
    expect(actual).toBe(expected);
  });

const allowanceSuite = <E>(
  name: string,
  layer: () => Layer.Layer<OperationalStore, E>,
  enabled: boolean,
) => {
  describe.skipIf(!enabled)(`daily mail allowances (${name})`, () => {
    const run = <A, F>(effect: Effect.Effect<A, F, OperationalStore>) =>
      effect.pipe(Effect.provide(layer()), Effect.orDie);

    it.live("counts per key and day, all or nothing", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const id = randomTokenHex(6);
          const day = Date.UTC(2026, 11, 23);
          const both = [
            { key: `a:${id}`, limit: 3 },
            { key: `b:${id}`, limit: 1 },
          ];
          yield* expectValue(store.takeMailAllowance(both, day), true);
          // `b` is used up, so `a` must not be charged for the refused mail.
          yield* expectValue(store.takeMailAllowance(both, day + 1000), false);
          const onlyA = [{ key: `a:${id}`, limit: 3 }];
          yield* expectValue(store.takeMailAllowance(onlyA, day + 2000), true);
          yield* expectValue(store.takeMailAllowance(onlyA, day + DAY_MS - 1), true);
          yield* expectValue(store.takeMailAllowance(onlyA, day + DAY_MS - 1), false);
          yield* expectValue(store.takeMailAllowance(onlyA, day + DAY_MS), true);
          yield* expectValue(store.takeMailAllowance([{ key: `z:${id}`, limit: 0 }], day), false);
        }),
      ),
    );

    it.live("never lets concurrent requests past the limit", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const id = randomTokenHex(6);
          const nowMs = yield* Clock.currentTimeMillis;
          const taken = yield* Effect.forEach(
            Array.from({ length: 40 }, (_, index) => index),
            (index) =>
              store.takeMailAllowance(
                index % 2 === 0
                  ? [
                      { key: `w:${id}`, limit: 5 },
                      { key: `r:${id}`, limit: 100 },
                    ]
                  : [
                      { key: `r:${id}`, limit: 100 },
                      { key: `w:${id}`, limit: 5 },
                    ],
                nowMs,
              ),
            { concurrency: 8 },
          );
          expect(taken.filter(Boolean)).toHaveLength(5);
        }),
      ),
    );

    it.live("limits the person, the workspace and the recipient separately", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const id = randomTokenHex(6);
          const send = (
            userId: string,
            {
              billingEnabled = true,
              to,
              workspaceId,
            }: {
              readonly billingEnabled?: boolean;
              readonly to: string;
              readonly workspaceId: string;
            },
          ) =>
            takeUserMail({
              billingEnabled,
              store,
              to,
              userId: `${userId}_${id}`,
              workspaceId: `${workspaceId}_${id}`,
            });
          const countSent = (times: number, one: (index: number) => Effect.Effect<boolean>) =>
            Effect.map(
              Effect.forEach(
                Array.from({ length: times }, (_, index) => index),
                one,
                { concurrency: 1 },
              ),
              (results) => results.filter(Boolean).length,
            );

          // A new workspace is on the free plan. Opening more of them gives no extra mail.
          yield* expectValue(
            countSent(30, (index) =>
              send("u1", {
                to: `a${String(index)}_${id}@client.example`,
                workspaceId: `ws${String(index)}`,
              }),
            ),
            freeDailyMailLimit,
          );
          // Nor does adding members to one workspace.
          yield* expectValue(
            countSent(30, (index) =>
              send(`m${String(index)}`, {
                to: `b${String(index)}_${id}@client.example`,
                workspaceId: "ws_team",
              }),
            ),
            freeDailyMailLimit,
          );
          // One address is protected across unrelated senders, whatever its letter case.
          yield* expectValue(
            countSent(20, (index) =>
              send(`s${String(index)}`, {
                to: index % 2 === 0 ? `victim_${id}@client.example` : `VICTIM_${id}@Client.example`,
                workspaceId: `ws_s${String(index)}`,
              }),
            ),
            recipientDailyMailLimit,
          );
          // Self-hosted servers have no plans, and still have a limit.
          yield* expectValue(
            countSent(paidDailyMailLimit + 5, (index) =>
              send("u_self", {
                billingEnabled: false,
                to: `c${String(index)}_${id}@client.example`,
                workspaceId: "ws_self",
              }),
            ),
            paidDailyMailLimit,
          );
        }),
      ),
    );

    it.live("limits mail to owners for each workspace, owner and sort", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const id = randomTokenHex(6);
          const countSent = (
            times: number,
            one: (index: number) => {
              readonly billingEnabled?: boolean;
              readonly sort?: OwnerMailSort;
              readonly to: string;
              readonly workspaceId: string;
            },
          ) =>
            Effect.map(
              Effect.forEach(
                Array.from({ length: times }, (_, index) => one(index)),
                (mail) =>
                  takeOwnerMail({
                    billingEnabled: mail.billingEnabled ?? true,
                    sort: mail.sort ?? "post",
                    store,
                    to: `${mail.to}_${id}@client.example`,
                    workspaceId: `${mail.workspaceId}_${id}`,
                  }),
                { concurrency: 1 },
              ),
              (results) => results.filter(Boolean).length,
            );

          // Opening more free workspaces gives no extra mail.
          yield* expectValue(
            countSent(30, (index) => ({
              to: index % 2 === 0 ? "owner" : "OWNER",
              workspaceId: `ws${String(index)}`,
            })),
            freeDailyMailLimit,
          );
          // Nor does adding owners to one of them.
          yield* expectValue(
            countSent(30, (index) => ({ to: `o${String(index)}`, workspaceId: "ws_team" })),
            freeDailyMailLimit,
          );
          // Another sort of mail still goes out, and so does the mail of a paid or own server.
          yield* expectValue(
            countSent(30, () => ({ sort: "adApproval", to: "owner", workspaceId: "ws0" })),
            freeDailyMailLimit,
          );
          yield* expectValue(
            countSent(paidDailyMailLimit + 5, () => ({
              billingEnabled: false,
              to: "owner",
              workspaceId: "ws_own_server",
            })),
            paidDailyMailLimit,
          );
        }),
      ),
    );

    it.live("keeps verification mail apart from mail other people send", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const to = `new_${randomTokenHex(6)}@client.example`;
          for (let index = 0; index < recipientDailyMailLimit; index += 1) {
            yield* takeUserMail({
              billingEnabled: false,
              store,
              to,
              userId: `u_${to}`,
              workspaceId: `ws_${to}`,
            });
          }
          for (let index = 0; index < recipientDailyMailLimit; index += 1) {
            yield* expectValue(takeVerificationMail(store, to), true);
          }
          yield* expectValue(takeVerificationMail(store, to), false);
        }),
      ),
    );

    it.live("always lets a new verification mail through in the next hour", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const to = `target_${randomTokenHex(6)}@client.example`;
          const clock = yield* Clock.Clock;
          const takeAt = (minutes: number, address = to) => {
            const nowMs = Date.UTC(2026, 11, 23, 9, minutes);

            return takeVerificationMail(store, address).pipe(
              Effect.provideService(Clock.Clock, {
                currentTimeMillis: Effect.succeed(nowMs),
                currentTimeMillisUnsafe: () => nowMs,
                currentTimeNanos: clock.currentTimeNanos,
                currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
                monotonicTimeNanos: clock.monotonicTimeNanos,
                monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
                sleep: (duration) => clock.sleep(duration),
              }),
            );
          };
          // Someone who doesn't own the address asks until nothing is sent any more.
          for (let index = 0; index < recipientDailyMailLimit; index += 1) {
            yield* expectValue(takeAt(59), true);
          }
          yield* expectValue(takeAt(59), false);

          for (const minutes of [60, 120, 180]) {
            yield* expectValue(takeAt(minutes, to.toUpperCase()), true);
            yield* expectValue(takeAt(minutes + 59), false);
          }
        }),
      ),
    );

    it.live("sends one mail once a day, and tries again one that didn't go out", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const mailKey = `once:${randomTokenHex(6)}`;
          let sent = 0;
          const send = (result: Effect.Effect<boolean, string>) =>
            sendMailOnce(
              store,
              mailKey,
              Effect.suspend(() => {
                sent += 1;

                return result;
              }),
            ).pipe(Effect.ignore);
          const twiceAtOnce = (result: Effect.Effect<boolean, string>) =>
            Effect.all([send(result), send(result)], { concurrency: "unbounded", discard: true });

          yield* send(Effect.succeed(false));
          yield* send(Effect.fail("Mail server is down"));
          expect(sent).toBe(2);
          yield* twiceAtOnce(Effect.delay(Effect.succeed(true), 20));
          expect(sent).toBe(3);
          yield* send(Effect.succeed(true));
          expect(sent).toBe(3);
        }),
      ),
    );

    it.live("forgets the counters of a deleted person or workspace, and nobody else's", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const id = randomTokenHex(6);
          const maya = { email: `Maya-${id}@northstar.example`, userId: `usr_maya_${id}` };
          const leo = { email: `leo-${id}@northstar.example`, userId: `usr_leo_${id}` };
          const workspaceId = `ws_${id}`;
          const sendAs = ({ email, userId }: typeof maya) =>
            takeUserMail({ billingEnabled: false, store, to: email, userId, workspaceId });
          const keyOf = (name: string, subject: string) => mailAllowanceKey({ name, subject });
          /** Which of the counters still count anything: a used one refuses a limit of 1. */
          const kept = (keys: readonly string[]) =>
            Effect.gen(function* () {
              const nowMs = yield* Clock.currentTimeMillis;
              const used: string[] = [];
              for (const key of keys) {
                if (!(yield* store.takeMailAllowance([{ key, limit: 1 }], nowMs))) {
                  used.push(key);
                }
              }

              return used;
            });

          yield* sendAs(maya);
          yield* sendAs(leo);
          yield* takeVerificationMail(store, maya.email);
          yield* store.upsertMembership({
            email: maya.email,
            mfaEnabled: false,
            name: "Maya Chen",
            role: "owner",
            userId: maya.userId,
            workspaceId: `ws_other_${id}`,
          });
          const hour = Math.floor((yield* Clock.currentTimeMillis) / 3_600_000);
          const ofMaya = [
            yield* keyOf("share-user", maya.userId),
            yield* keyOf("share-recipient", maya.email.toLowerCase()),
            yield* keyOf(`verify-hour-${String(hour)}`, maya.email.toLowerCase()),
          ];
          const ofLeo = [
            yield* keyOf("share-user", leo.userId),
            yield* keyOf("share-recipient", leo.email),
          ];
          const ofWorkspace = [yield* keyOf("share-workspace", workspaceId)];

          // Her address is only known from the membership that goes with her.
          yield* store.deleteUserData(maya.userId);
          const afterMaya = yield* kept([...ofMaya, ...ofLeo, ...ofWorkspace]);
          expect(afterMaya).toEqual([...ofLeo, ...ofWorkspace]);

          // His memberships were gone before, as when someone deletes their own account.
          yield* store.deleteUserData(leo.userId, leo.email);
          const afterLeo = yield* kept(ofLeo);
          expect(afterLeo).toEqual([]);

          yield* store.deleteWorkspaceData(workspaceId);
          const afterWorkspace = yield* kept(ofWorkspace);
          expect(afterWorkspace).toEqual([]);
        }),
      ),
    );

    it.live("forgets counters of past days", () =>
      run(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const id = randomTokenHex(6);
          const old = Date.UTC(2020, 0, 1);
          yield* store.takeMailAllowance([{ key: `old:${id}`, limit: 1 }], old);
          const pruned = yield* store.pruneMailAllowances(old + DAY_MS);
          expect(pruned).toBeGreaterThanOrEqual(1);
          yield* expectValue(store.takeMailAllowance([{ key: `old:${id}`, limit: 1 }], old), true);
          yield* store.pruneMailAllowances(old + DAY_MS);
        }),
      ),
    );
  });
};

allowanceSuite("memory", () => OperationalStoreMemory, true);
allowanceSuite("PostgreSQL", postgresLayer, postgresUrl.length > 0);
