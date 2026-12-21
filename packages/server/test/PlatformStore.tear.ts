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
  readonly profileCountForExtA: number;
}

interface State {
  readonly dlqClaimCount: number;
  readonly idempExecCount: Record<string, number>;
  readonly profileIdByExt: Record<string, string>;
  readonly sheetEverApproved: boolean;
  readonly sheetEverRejected: boolean;
  readonly sheetEverRolledBack: boolean;
  readonly sheetStatus: string;
  readonly uploadClaimCount: number;
  readonly writesEnabled: boolean;
  readonly dailyCap: number;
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
      const res = await app.runtime.runPromise(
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
        created: res.created,
        externalId: action.externalId,
        kind: "profile",
        profileId: res.profile.id,
      };
    }

    if (action.op === "reserveIdemp") {
      const res = await app.runtime.runPromise(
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

      return { hash: action.hash, key: action.key, kind: "idemp", outcome: res.kind };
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
      const res = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.claimUploadSessionTransition({
            mediaId: UPLOAD_ID,
            targetStatus: action.target,
            workspaceId: WS,
          });
        }),
      );

      return { kind: "upload", outcome: res.kind, target: action.target };
    }

    if (action.op === "claimDlqReplay") {
      const res = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.claimWebhookDlqForReplay(WS, "wh_ep_1", DLQ_ID);
        }),
      );

      return { kind: "dlq", outcome: res.kind };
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
      const res = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.approveAdChangeSheet({
            approvedBy: "usr_owner",
            changeSheetId: SHEET_ID,
            workspaceId: WS,
          });
        }),
      );

      return { kind: "sheet", op: "approve", outcome: res.kind };
    }

    if (action.op === "rejectSheet") {
      const res = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* PlatformStore;

          return yield* store.rejectAdChangeSheet({
            changeSheetId: SHEET_ID,
            workspaceId: WS,
          });
        }),
      );

      return { kind: "sheet", op: "reject", outcome: res.kind };
    }

    const res = await app.runtime.runPromise(
      Effect.gen(function* () {
        const store = yield* PlatformStore;

        return yield* store.rollbackAdChangeSheet({
          changeSheetId: SHEET_ID,
          workspaceId: WS,
        });
      }),
    );

    return { kind: "sheet", op: "rollback", outcome: res.kind };
  },
  close: async (app) => {
    await app.runtime.dispose();
  },
  observe: async (app) => {
    const page = await app.runtime.runPromise(
      Effect.gen(function* () {
        const store = yield* PlatformStore;

        return yield* store.listProfiles({ externalId: "ext_a", limit: 10, workspaceId: WS });
      }),
    );

    return { profileCountForExtA: page.items.length };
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
            currentValue: "9000",
            field: "daily_budget",
            id: SHEET_ID,
            kind: "updateBudget",
            learningPhaseWarning: false,
            network: "meta",
            proposedBy: "usr_agent",
            proposedByKind: "agent",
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
  act(w, action) {
    w.hosts.store.send(action);
  },
  check(w) {
    assert(
      w.snapshots.store.profileCountForExtA <= 1,
      "unique-profile-external-id",
      `Duplicate profiles found for ext_a: ${String(w.snapshots.store.profileCountForExtA)}`,
    );
    assert(
      w.state.uploadClaimCount <= 1,
      "upload-claimed-at-most-once",
      `Upload session claimed ${String(w.state.uploadClaimCount)} times`,
    );
    assert(
      w.state.dlqClaimCount <= 1,
      "dlq-replayed-at-most-once",
      `DLQ entry replayed ${String(w.state.dlqClaimCount)} times`,
    );
  },
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ displayName: "Acme A", externalId: "ext_a", op: "upsertProfile" }, 2),
      choice<Act>({ displayName: "Acme B", externalId: "ext_a", op: "upsertProfile" }, 2),
      choice<Act>({ hash: "h1", key: "ik_1", op: "reserveIdemp" }, 2),
      choice<Act>({ hash: "h2", key: "ik_1", op: "reserveIdemp" }),
      choice<Act>({ hash: "h1", key: "ik_1", op: "completeIdemp" }),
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
  reply(w, _sent, rawReply) {
    const decoded = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(decoded)) {
      return;
    }

    const reply = decoded.value;

    if (reply.kind === "profile") {
      const prev = w.state.profileIdByExt[reply.externalId];
      if (prev !== undefined) {
        assert(
          prev === reply.profileId,
          "stable-profile-id-on-upsert",
          `Upsert created second profile ${reply.profileId} when ${prev} already existed`,
        );
      } else {
        w.state.profileIdByExt[reply.externalId] = reply.profileId;
      }
      return;
    }

    if (reply.kind === "idemp" && reply.outcome === "reserved") {
      const count = (w.state.idempExecCount[reply.key] ?? 0) + 1;
      w.state.idempExecCount[reply.key] = count;
      assert(
        count <= 1,
        "idempotency-at-most-once",
        `Idempotency key ${reply.key} reserved ${String(count)} times without release`,
      );
      return;
    }

    if (reply.kind === "upload" && reply.outcome === "claimed") {
      const mutable = w.state as { uploadClaimCount: number };
      mutable.uploadClaimCount += 1;
      return;
    }

    if (reply.kind === "dlq" && reply.outcome === "claimed") {
      const mutable = w.state as { dlqClaimCount: number };
      mutable.dlqClaimCount += 1;
      return;
    }

    if (reply.kind === "safety") {
      const mutable = w.state as { dailyCap: number; writesEnabled: boolean };
      mutable.writesEnabled = reply.enableWrites;
      mutable.dailyCap = reply.dailyCap;
      return;
    }

    if (reply.kind === "sheet") {
      const mutable = w.state as {
        sheetEverApproved: boolean;
        sheetEverRejected: boolean;
        sheetEverRolledBack: boolean;
        sheetStatus: string;
      };
      if (reply.op === "approve" && reply.outcome === "approved") {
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
    dailyCap: 0,
    dlqClaimCount: 0,
    idempExecCount: {},
    profileIdByExt: {},
    sheetEverApproved: false,
    sheetEverRejected: false,
    sheetEverRolledBack: false,
    sheetStatus: "pendingApproval",
    uploadClaimCount: 0,
    writesEnabled: false,
  }),
});
