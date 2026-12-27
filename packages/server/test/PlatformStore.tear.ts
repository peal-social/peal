import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";

type Act =
  | { readonly op: "upsertProfile"; readonly externalId: string; readonly displayName: string }
  | { readonly op: "reserveIdemp"; readonly key: string; readonly hash: string }
  | { readonly op: "completeIdemp"; readonly key: string; readonly hash: string }
  | { readonly op: "releaseIdemp"; readonly key: string }
  | { readonly op: "claimUpload"; readonly target: "completing" | "aborting" }
  | { readonly op: "claimDlqReplay" }
  | { readonly op: "setSafety"; readonly enableWrites: boolean; readonly dailyCap: number }
  | { readonly op: "approveSheet" }
  | { readonly op: "rejectSheet" }
  | { readonly op: "rollbackSheet" };

const ReplySchema = Schema.Union([
  Schema.Struct({
    created: Schema.Boolean,
    externalId: Schema.String,
    kind: Schema.Literal("profile"),
    profileId: Schema.String,
  }),
  Schema.Struct({
    hash: Schema.String,
    key: Schema.String,
    kind: Schema.Literal("idemp"),
    outcome: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("upload"), outcome: Schema.String, target: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("dlq"), outcome: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("safety"),
    enableWrites: Schema.Boolean,
    dailyCap: Schema.Int,
  }),
  Schema.Struct({ kind: Schema.Literal("sheet"), op: Schema.String, outcome: Schema.String }),
]);
type Reply = typeof ReplySchema.Type;

interface Snap {
  readonly dailyCap: number;
  readonly profileCountForExtA: number;
  readonly writesEnabled: boolean;
}

interface SafetySnapshot {
  readonly dailyCap: number;
  readonly enableWrites: boolean;
}

interface State {
  readonly currentStep: number;
  readonly dailyCap: number;
  readonly dlqClaimCount: number;
  readonly idempCompleted: Record<string, boolean>;
  readonly idempExecCount: Record<string, number>;
  readonly profileIdByExt: Record<string, string>;
  readonly sheetEverApproved: boolean;
  readonly sheetEverRejected: boolean;
  readonly sheetEverRolledBack: boolean;
  readonly sheetStatus: string;
  readonly stepReleasedKeys: Record<string, number>;
  readonly stepSafetyChoices: SafetySnapshot[];
  readonly stepStartDailyCap: number;
  readonly stepStartIdempCompleted: Record<string, boolean>;
  readonly stepStartWritesEnabled: boolean;
  readonly uploadClaimCount: number;
  readonly writesEnabled: boolean;
}

interface StoreApp {
  readonly runtime: ManagedRuntime.ManagedRuntime<PlatformStore, never>;
}

const WS = "ws_platform_tear";
const SHEET_ID = "acs_tear_1";
const UPLOAD_ID = "med_tear_1";
const DLQ_ID = "whd_tear_1";
const PROPOSED_DAILY = 10_000;

const storeHost = host<StoreApp, Act, Reply, Snap>({
  act: async (app, action) => {
    if (action.op === "upsertProfile") {
      const result = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.upsertProfile({
            displayName: action.displayName,
            externalId: action.externalId,
            workspaceId: WS,
          });
        }),
      );

      return {
        created: result.created,
        externalId: action.externalId,
        kind: "profile",
        profileId: result.profile.id,
      };
    }

    if (action.op === "reserveIdemp") {
      const result = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.reserveIdempotencyKey({
            key: action.key,
            method: "POST",
            path: "/v1/profiles",
            requestHash: action.hash,
            workspaceId: WS,
          });
        }),
      );

      return { hash: action.hash, key: action.key, kind: "idemp", outcome: result.kind };
    }

    if (action.op === "completeIdemp") {
      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;
          yield* store.storeIdempotencyResponse({
            key: action.key,
            method: "POST",
            path: "/v1/profiles",
            requestHash: action.hash,
            responseJson: "{}",
            statusCode: 200,
            workspaceId: WS,
          });
        }),
      );

      return { hash: action.hash, key: action.key, kind: "idemp", outcome: "stored" };
    }

    if (action.op === "releaseIdemp") {
      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;
          yield* store.releaseIdempotencyKey({
            key: action.key,
            method: "POST",
            path: "/v1/profiles",
            workspaceId: WS,
          });
        }),
      );

      return { hash: "", key: action.key, kind: "idemp", outcome: "released" };
    }

    if (action.op === "claimUpload") {
      const result = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.claimUploadSessionTransition({
            mediaId: UPLOAD_ID,
            targetStatus: action.target,
            workspaceId: WS,
          });
        }),
      );

      return { kind: "upload", outcome: result.kind, target: action.target };
    }

    if (action.op === "claimDlqReplay") {
      const result = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.claimWebhookDlqForReplay({
            workspaceId: WS,
            endpointId: "wh_ep_1",
            deliveryId: DLQ_ID,
          });
        }),
      );

      return { kind: "dlq", outcome: result.kind };
    }

    if (action.op === "setSafety") {
      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;
          yield* store.upsertAdAccountSafety(WS, {
            adAccountId: "ad_tear_1",
            currency: "USD",
            dailyBudgetCapMinorUnits: action.dailyCap,
            enableWrites: action.enableWrites,
            learningPhaseWarnDeltaPct: 20,
            max24hBudgetDeltaPct: 50,
            maxCampaignsCreatedPer24h: 10,
            monthlySpendCeilingMinorUnits: action.dailyCap * 31,
            status: action.enableWrites ? "writesApproved" : "connectedReadOnly",
          });
        }),
      );

      return { dailyCap: action.dailyCap, enableWrites: action.enableWrites, kind: "safety" };
    }

    if (action.op === "approveSheet") {
      const result = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.approveAdChangeSheet({
            approvedBy: "usr_owner",
            changeSheetId: SHEET_ID,
            workspaceId: WS,
          });
        }),
      );

      return { kind: "sheet", op: "approve", outcome: result.kind };
    }

    if (action.op === "rejectSheet") {
      const result = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.rejectAdChangeSheet({
            changeSheetId: SHEET_ID,
            workspaceId: WS,
          });
        }),
      );

      return { kind: "sheet", op: "reject", outcome: result.kind };
    }

    const rolledBack = await app.runtime.runPromise(
      Effect.gen(function* () {
        const store = yield* PlatformStore;

        return yield* store.rollbackAdChangeSheet({
          changeSheetId: SHEET_ID,
          workspaceId: WS,
        });
      }),
    );

    return { kind: "sheet", op: "rollback", outcome: rolledBack.kind };
  },
  close: async (app) => {
    await app.runtime.dispose();
  },
  observe: async (app) => {
    const { page, safety } = await app.runtime.runPromise(
      Effect.gen(function* () {
        const store = yield* PlatformStore;
        const profilesPage = yield* store.listProfiles({
          externalId: "ext_a",
          limit: 10,
          workspaceId: WS,
        });
        const safetyOpt = yield* store.getAdAccountSafety(WS, "ad_tear_1");

        return { page: profilesPage, safety: safetyOpt };
      }),
    );

    return {
      dailyCap: Option.isSome(safety) ? safety.value.dailyBudgetCapMinorUnits : 0,
      profileCountForExtA: page.items.length,
      writesEnabled: Option.isSome(safety) ? safety.value.enableWrites : false,
    };
  },
  open: async () => {
    const runtime = ManagedRuntime.make(PlatformStoreMemory);
    await runtime.runPromise(
      Effect.gen(function* () {
        const store = yield* PlatformStore;
        yield* store.createUploadSession({
          mediaId: UPLOAD_ID,
          objectKey: "ws_platform_tear/med_tear_1.mp4",
          publicUrl: "https://cdn.peal.example/med_tear_1.mp4",
          uploadId: "up_1",
          workspaceId: WS,
        });
        yield* store.quarantineWebhookDelivery({
          attempts: 3,
          deliveryId: DLQ_ID,
          endpointId: "wh_ep_1",
          endpointUrl: "https://hook.example.com",
          eventId: "evt_1",
          eventType: "post.published",
          lastError: "HTTP 500",
          lastStatusCode: 500,
          payloadJson: "{}",
          workspaceId: WS,
        });
        yield* store.createAdChangeSheet({
          proposedDailyBudgetMinorUnits: PROPOSED_DAILY,
          sheet: {
            adAccountId: "ad_tear_1",
            approvedBy: null,
            budgetDeltaPct: 10,
            createdAt: "2026-12-20T00:00:00.000Z",
            currency: "USD",
            currentDailyBudgetMinorUnits: null,
            currentValue: "9000",
            field: "daily_budget",
            id: SHEET_ID,
            kind: "updateBudget",
            learningPhaseWarning: false,
            network: "meta",
            proposedBy: "usr_agent",
            proposedByCredentialId: null,
            proposedByKind: "agent",
            proposedDailyBudgetMinorUnits: null,
            proposedValue: "10000",
            rationale: "Tear verification",
            status: "pendingApproval",
            targetRef: "cmp_1",
          },
          workspaceId: WS,
        });
      }),
    );

    return { runtime };
  },
});

export default test<Act, State, { readonly store: typeof storeHost }>({
  act(world, action) {
    const mutable = world.state as {
      currentStep: number;
      stepReleasedKeys: Record<string, number>;
      stepSafetyChoices: SafetySnapshot[];
      stepStartDailyCap: number;
      stepStartIdempCompleted: Record<string, boolean>;
      stepStartWritesEnabled: boolean;
    };

    if (mutable.currentStep !== world.step) {
      mutable.currentStep = world.step;
      mutable.stepStartWritesEnabled =
        world.snapshots.store?.writesEnabled ?? world.state.writesEnabled;
      mutable.stepStartDailyCap = world.snapshots.store?.dailyCap ?? world.state.dailyCap;
      mutable.stepStartIdempCompleted = { ...world.state.idempCompleted };
      mutable.stepSafetyChoices = [];
      mutable.stepReleasedKeys = {};
    }

    if (action.op === "setSafety") {
      mutable.stepSafetyChoices.push({
        dailyCap: action.dailyCap,
        enableWrites: action.enableWrites,
      });
    } else if (action.op === "releaseIdemp") {
      mutable.stepReleasedKeys[action.key] = (mutable.stepReleasedKeys[action.key] ?? 0) + 1;
    }

    world.hosts.store.send(action);
  },
  check(world) {
    assert(
      world.snapshots.store.profileCountForExtA <= 1,
      "unique-profile-external-id",
      `Duplicate profiles found for ext_a: ${String(world.snapshots.store.profileCountForExtA)}`,
    );
    assert(
      world.state.uploadClaimCount <= 1,
      "upload-claimed-at-most-once",
      `Upload session claimed ${String(world.state.uploadClaimCount)} times`,
    );
    assert(
      world.state.dlqClaimCount <= 1,
      "dlq-replayed-at-most-once",
      `DLQ entry replayed ${String(world.state.dlqClaimCount)} times`,
    );
    if (world.state.stepSafetyChoices.length === 1) {
      const expected = world.state.stepSafetyChoices[0];
      if (expected !== undefined) {
        assert(
          world.snapshots.store.writesEnabled === expected.enableWrites &&
            world.snapshots.store.dailyCap === expected.dailyCap,
          "safety-config-persisted",
          `Expected safety (${String(expected.enableWrites)}, ${String(expected.dailyCap)}), got (${String(world.snapshots.store.writesEnabled)}, ${String(world.snapshots.store.dailyCap)})`,
        );
      }
    }
  },
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ displayName: "Acme A", externalId: "ext_a", op: "upsertProfile" }, 2),
      choice<Act>({ displayName: "Acme B", externalId: "ext_a", op: "upsertProfile" }, 2),
      choice<Act>({ hash: "h1", key: "ik_1", op: "reserveIdemp" }, 2),
      choice<Act>({ hash: "h2", key: "ik_1", op: "reserveIdemp" }),
      choice<Act>({ hash: "h1", key: "ik_1", op: "completeIdemp" }),
      choice<Act>({ key: "ik_1", op: "releaseIdemp" }),
      choice<Act>({ op: "claimUpload", target: "completing" }, 2),
      choice<Act>({ op: "claimUpload", target: "aborting" }, 2),
      choice<Act>({ op: "claimDlqReplay" }, 2),
      choice<Act>({ dailyCap: 5_000, enableWrites: true, op: "setSafety" }),
      choice<Act>({ dailyCap: 20_000, enableWrites: true, op: "setSafety" }),
      choice<Act>({ dailyCap: 20_000, enableWrites: false, op: "setSafety" }),
      choice<Act>({ op: "approveSheet" }, 2),
      choice<Act>({ op: "rejectSheet" }, 2),
      choice<Act>({ op: "rollbackSheet" }, 2),
    ];
  },
  concurrency: 2,
  hosts: { store: storeHost },
  id: "platform-store-concurrency-and-safety",
  maxSteps: 16,
  reply(world, _sent, rawReply) {
    const maybeReply = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(maybeReply)) {
      return;
    }

    const reply = maybeReply.value;

    if (reply.kind === "profile") {
      const prev = world.state.profileIdByExt[reply.externalId];
      if (prev !== undefined) {
        assert(
          prev === reply.profileId,
          "stable-profile-id-on-upsert",
          `Upsert created second profile ${reply.profileId} when ${prev} already existed`,
        );
      } else {
        world.state.profileIdByExt[reply.externalId] = reply.profileId;
      }
      return;
    }

    if (reply.kind === "idemp") {
      if (reply.outcome === "reserved") {
        assert(
          world.state.stepStartIdempCompleted[reply.key] !== true,
          "completed-idemp-never-re-reserved",
          `Completed idempotency key ${reply.key} was reserved again`,
        );
        const count = (world.state.idempExecCount[reply.key] ?? 0) + 1;
        world.state.idempExecCount[reply.key] = count;
        const allowedInStep = 1 + (world.state.stepReleasedKeys[reply.key] ?? 0);
        assert(
          count <= allowedInStep,
          "idempotency-at-most-once",
          `Idempotency key ${reply.key} reserved ${String(count)} times without release (allowed ${String(allowedInStep)})`,
        );
      } else if (reply.outcome === "released") {
        if (world.state.idempCompleted[reply.key] !== true) {
          world.state.idempExecCount[reply.key] = Math.max(
            0,
            (world.state.idempExecCount[reply.key] ?? 0) - 1,
          );
        }
      } else if (reply.outcome === "stored") {
        world.state.idempCompleted[reply.key] = true;
        world.state.idempExecCount[reply.key] = 0;
      }
      return;
    }

    if (reply.kind === "upload" && reply.outcome === "claimed") {
      const mutable = world.state as { uploadClaimCount: number };
      mutable.uploadClaimCount += 1;
      return;
    }

    if (reply.kind === "dlq" && reply.outcome === "claimed") {
      const mutable = world.state as { dlqClaimCount: number };
      mutable.dlqClaimCount += 1;
      return;
    }

    if (reply.kind === "safety") {
      const mutable = world.state as { dailyCap: number; writesEnabled: boolean };
      mutable.writesEnabled = reply.enableWrites;
      mutable.dailyCap = reply.dailyCap;
      return;
    }

    if (reply.kind === "sheet") {
      const mutable = world.state as {
        sheetEverApproved: boolean;
        sheetEverRejected: boolean;
        sheetEverRolledBack: boolean;
        sheetStatus: string;
      };
      if (reply.op === "approve" && reply.outcome === "approved") {
        const candidateSafety: readonly SafetySnapshot[] = [
          {
            dailyCap: world.state.stepStartDailyCap,
            enableWrites: world.state.stepStartWritesEnabled,
          },
          ...world.state.stepSafetyChoices,
        ];
        assert(
          candidateSafety.some((candidate) => candidate.enableWrites),
          "approval-requires-writes-enabled",
          "Change sheet was approved while writesEnabled was false",
        );
        assert(
          candidateSafety.some(
            (candidate) => candidate.enableWrites && candidate.dailyCap >= PROPOSED_DAILY,
          ),
          "approval-respects-daily-cap",
          `Change sheet with daily budget ${String(PROPOSED_DAILY)} was approved when dailyCap was below the proposed budget`,
        );
        assert(
          !mutable.sheetEverRejected,
          "rejected-never-approved",
          "Rejected sheet was approved",
        );
        assert(
          !mutable.sheetEverRolledBack,
          "rolled-back-never-approved",
          "Rolled-back sheet was approved",
        );
        mutable.sheetEverApproved = true;
        mutable.sheetStatus = "approved";
      } else if (reply.op === "reject" && reply.outcome === "updated") {
        assert(
          !mutable.sheetEverApproved,
          "approved-never-rejected",
          "Approved sheet was rejected",
        );
        mutable.sheetEverRejected = true;
        mutable.sheetStatus = "rejected";
      } else if (reply.op === "rollback" && reply.outcome === "updated") {
        assert(
          mutable.sheetEverApproved,
          "no-rollback-before-approval",
          "Unapproved sheet was rolled back",
        );
        mutable.sheetEverRolledBack = true;
        mutable.sheetStatus = "rolledBack";
      }
    }
  },
  state: () => ({
    currentStep: -1,
    dailyCap: 0,
    dlqClaimCount: 0,
    idempCompleted: {},
    idempExecCount: {},
    profileIdByExt: {},
    sheetEverApproved: false,
    sheetEverRejected: false,
    sheetEverRolledBack: false,
    sheetStatus: "pendingApproval",
    stepReleasedKeys: {},
    stepSafetyChoices: [],
    stepStartDailyCap: 0,
    stepStartIdempCompleted: {},
    stepStartWritesEnabled: false,
    uploadClaimCount: 0,
    writesEnabled: false,
  }),
});
