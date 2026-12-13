import * as InMemory from "@alchemy.run/domain/InMemory";
import { VaultTest } from "@alchemy.run/domain/Vault";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import type { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Access } from "../src/Access.model.ts";
import { Account } from "../src/Account/Account.aggregate.ts";
import { CloseAccount } from "../src/Account/CloseAccount.command.ts";
import { ClosingLive } from "../src/Account/Closing.policy.ts";
import { Closure, ClosureLive } from "../src/Account/Closure.view.ts";
import { ForgetAccountLive } from "../src/Account/ForgetAccount.saga.ts";
import { Erasure } from "../src/Erasure/Erasure.external.ts";
import { InvitationMail } from "../src/Invitation/InvitationMail.external.ts";
import { InvitingLive } from "../src/Invitation/Inviting.policy.ts";
import { LapsingLive } from "../src/Invitation/Lapsing.policy.ts";
import { PendingInvitationsLive } from "../src/Invitation/PendingInvitations.query.ts";
import { KeysLive } from "../src/Key/Keys.view.ts";
import { OffboardingLive } from "../src/Partner/Offboarding.policy.ts";
import { PartnerKeysLive } from "../src/Partner/PartnerKeys.view.ts";
import { PartnershipLive } from "../src/Partner/Partnership.view.ts";
import { SelfServiceLive } from "../src/Partner/SelfService.query.ts";
import { TenancyLive } from "../src/Partner/Tenancy.query.ts";
import { AddMember } from "../src/Workspace/AddMember.command.ts";
import { BelongingsLive } from "../src/Workspace/Belongings.query.ts";
import { BySlugLive } from "../src/Workspace/BySlug.query.ts";
import { ChangeRole } from "../src/Workspace/ChangeRole.command.ts";
import { CreateWorkspace } from "../src/Workspace/CreateWorkspace.command.ts";
import { CustomerOfLive } from "../src/Workspace/CustomerOf.query.ts";
import { EraseWorkspaceLive } from "../src/Workspace/EraseWorkspace.saga.ts";
import { ErasingLive } from "../src/Workspace/Erasing.policy.ts";
import { Founding } from "../src/Workspace/Founding.decision.ts";
import { MembersLive } from "../src/Workspace/Members.view.ts";
import { Memberships } from "../src/Workspace/Memberships.view.ts";
import { OversightLive } from "../src/Workspace/Oversight.query.ts";
import { RemoveMember } from "../src/Workspace/RemoveMember.command.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import { WorkspacesLive } from "../src/Workspace/Workspaces.query.ts";
import { WorkspacesOfLive } from "../src/Workspace/WorkspacesOf.query.ts";
import {
  admin,
  as,
  createWorkspace,
  editor,
  otherSlug,
  otherWs,
  owner,
  someone,
  ws,
} from "./fixtures.ts";

// Regression tests for ForgetAccount saga role checks and Legal Hold ordering (C-10).
// Synthetic ids only.

interface HarnessOptions {
  /** Override `Memberships.get` for `ForgetAccountLive` to simulate a lagging view. */
  readonly staleMemberships?: (
    userId: UserId,
  ) => Option.Option<{ readonly workspaces: Readonly<Record<string, Role>> }> | undefined;
  /** Runs right after `ForgetAccountLive`'s `workspaces.get` reads a workspace. */
  readonly onWorkspaceRead?: (
    workspaceId: WorkspaceId,
    workspaces: Workspace["Service"],
  ) => Effect.Effect<void>;
}

const makeHarness = (options: HarnessOptions = {}) => {
  const platform = InMemory.make({
    manual: true,
    now: () => Date.parse("2026-11-30T10:00:00Z"),
  });

  const holdCalls: Array<UserId> = [];
  const forgetCalls: Array<{
    readonly userId: UserId;
    readonly workspaceIds: ReadonlyArray<WorkspaceId>;
  }> = [];
  const closeCalls: Array<UserId> = [];

  const erasureLayer = Erasure.toLayer(
    Effect.succeed({
      erase: () => Effect.succeed("done" as const),
      forget: ({ userId, workspaceIds }) =>
        Effect.sync(() => {
          forgetCalls.push({ userId, workspaceIds });
          return "done" as const;
        }),
      hold: ({ userId }) =>
        Effect.sync(() => {
          holdCalls.push(userId);
        }),
      close: ({ userId }) =>
        Effect.sync(() => {
          closeCalls.push(userId);
        }),
    }),
  );

  const mailLayer = InvitationMail.toLayer(
    Effect.succeed({
      send: () => Effect.void,
    }),
  );

  const membershipsWrapper = Layer.effect(
    Memberships,
    Effect.gen(function* () {
      const real = yield* Memberships;

      return {
        ...real,
        get: (key, opts) => {
          const override = options.staleMemberships?.(key);
          return override !== undefined ? Effect.succeed(override) : real.get(key, opts);
        },
      };
    }),
  );

  const workspaceWrapper = Layer.effect(
    Workspace,
    Effect.gen(function* () {
      const real = yield* Workspace;

      return {
        ...real,
        get: (ref) =>
          Effect.gen(function* () {
            const state = yield* real.get(ref);
            const workspaceId = Predicate.isString(ref) ? ref : ref.id;
            if (options.onWorkspaceRead !== undefined) {
              yield* options.onWorkspaceRead(workspaceId, real);
            }

            return state;
          }),
      };
    }),
  );

  const customForgetAccount = ForgetAccountLive.pipe(
    Layer.provide(Layer.mergeAll(membershipsWrapper, workspaceWrapper)),
  );

  const handlers = Layer.mergeAll(
    MembersLive,
    KeysLive,
    InvitingLive,
    LapsingLive,
    PendingInvitationsLive,
    WorkspacesLive,
    CustomerOfLive,
    WorkspacesOfLive,
    BySlugLive,
    ErasingLive,
    ClosingLive,
    ClosureLive,
    OversightLive,
    BelongingsLive,
    EraseWorkspaceLive,
    customForgetAccount,
    PartnershipLive,
    PartnerKeysLive,
    SelfServiceLive,
    TenancyLive,
    OffboardingLive,
  ).pipe(Layer.provide(Layer.mergeAll(erasureLayer, mailLayer)));

  const layer = Access.layer(handlers).pipe(
    Layer.provide(Layer.mergeAll(platform.layer, VaultTest)),
  );

  return {
    layer,
    control: platform.control,
    holdCalls,
    forgetCalls,
    closeCalls,
  };
};

describe("ForgetAccount role check and legal hold ordering", () => {
  it.effect(
    "lagging Memberships view saying non-owner while fresh Workspace says sole owner refuses in plan/1 without deleting solo workspaces or placing a legal hold",
    () => {
      const harness = makeHarness({
        staleMemberships: (userId) =>
          userId === editor
            ? Option.some({ workspaces: { [otherWs]: "owner", [ws]: "editor" } })
            : undefined,
      });

      return Effect.gen(function* () {
        const founding = yield* Founding;
        const workspaces = yield* Workspace;
        const accounts = yield* Account;
        const closure = yield* Closure;

        // Shared workspace ws: editor is promoted to sole owner while Memberships still lags as "editor".
        yield* founding
          .send(createWorkspace())
          .pipe(Effect.provideService(CurrentActor, someone(owner)));
        yield* workspaces
          .send(AddMember.make({ workspaceId: ws, userId: editor, role: "editor" }))
          .pipe(Effect.provideService(CurrentActor, as("owner", owner)));
        yield* workspaces
          .send(ChangeRole.make({ workspaceId: ws, userId: editor, role: "owner" }))
          .pipe(Effect.provideService(CurrentActor, as("owner", owner)));
        yield* workspaces
          .send(ChangeRole.make({ workspaceId: ws, userId: owner, role: "editor" }))
          .pipe(Effect.provideService(CurrentActor, as("owner", editor)));
        // Solo workspace otherWs owned by editor alone: if plan/1 used the stale role for ws,
        // round 1 would delete otherWs before RemoveMember(ws) discovered LastOwner.
        yield* founding
          .send(CreateWorkspace.make({ workspaceId: otherWs, name: "Studio Two", slug: otherSlug }))
          .pipe(Effect.provideService(CurrentActor, someone(editor)));
        yield* harness.control.drain;

        yield* accounts
          .send(CloseAccount.make({ userId: editor }))
          .pipe(Effect.provideService(CurrentActor, someone(editor)));
        yield* harness.control.drain;

        assert.deepStrictEqual(harness.holdCalls, []);
        assert.deepStrictEqual(harness.forgetCalls, []);
        assert.deepStrictEqual(harness.closeCalls, []);

        const accountState = yield* accounts.get(Account.ref(editor));
        assert.deepStrictEqual(accountState, { _tag: "Open" });

        const closureOption = yield* closure.get(Account.ref(editor));
        const closureView = Option.getOrUndefined(closureOption);
        assert.strictEqual(closureView?._tag, "Refused");
        if (closureView?._tag === "Refused") {
          assert.strictEqual(closureView.reason, "lastOwner");
          assert.deepStrictEqual(closureView.workspaceIds, [ws]);
        }

        const wsState = yield* workspaces.get(ws);
        assert.strictEqual(wsState._tag, "Active");
        if (wsState._tag === "Active") {
          assert.strictEqual(wsState.members[editor], "owner");
        }

        // Solo workspace must remain untouched because plan/1 refused before any removal round.
        const soloState = yield* workspaces.get(otherWs);
        assert.strictEqual(soloState._tag, "Active");
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "concurrent co-owner departure hitting LastOwner refuses without placing a legal hold, and a later closure after transferring ownership places the hold cleanly",
    () => {
      let raceTriggered = false;
      let raceArmed = false;

      const harness = makeHarness({
        onWorkspaceRead: (workspaceId, workspaces) =>
          Effect.gen(function* () {
            if (!raceArmed || raceTriggered || workspaceId !== ws) return;
            raceTriggered = true;
            // After plan/1 observes two owners, the co-owner leaves concurrently before RemoveMember runs.
            yield* workspaces
              .send(RemoveMember.make({ workspaceId: ws, userId: admin }))
              .pipe(Effect.provideService(CurrentActor, as("owner", admin)), Effect.orDie);
          }),
      });

      return Effect.gen(function* () {
        const founding = yield* Founding;
        const workspaces = yield* Workspace;
        const accounts = yield* Account;
        const closure = yield* Closure;

        yield* founding
          .send(createWorkspace())
          .pipe(Effect.provideService(CurrentActor, someone(owner)));
        yield* workspaces
          .send(AddMember.make({ workspaceId: ws, userId: admin, role: "owner" }))
          .pipe(Effect.provideService(CurrentActor, as("owner", owner)));
        yield* workspaces
          .send(AddMember.make({ workspaceId: ws, userId: editor, role: "editor" }))
          .pipe(Effect.provideService(CurrentActor, as("owner", owner)));
        yield* harness.control.drain;

        // First closing attempt: plan/1 sees 2 owners (owner + admin), then admin leaves concurrently.
        raceArmed = true;
        yield* accounts
          .send(CloseAccount.make({ userId: owner }))
          .pipe(Effect.provideService(CurrentActor, someone(owner)));
        yield* harness.control.drain;

        assert.strictEqual(raceTriggered, true);
        assert.deepStrictEqual(harness.holdCalls, []);
        assert.deepStrictEqual(harness.forgetCalls, []);
        assert.deepStrictEqual(harness.closeCalls, []);

        const accountAfterRefusal = yield* accounts.get(Account.ref(owner));
        assert.deepStrictEqual(accountAfterRefusal, { _tag: "Open" });

        const closureOptionAfterRefusal = yield* closure.get(Account.ref(owner));
        const closureAfterRefusal = Option.getOrUndefined(closureOptionAfterRefusal);
        assert.strictEqual(closureAfterRefusal?._tag, "Refused");
        if (closureAfterRefusal?._tag === "Refused") {
          assert.strictEqual(closureAfterRefusal.reason, "lastOwner");
          assert.deepStrictEqual(closureAfterRefusal.workspaceIds, [ws]);
        }

        // Owner transfers ownership to editor, then retries CloseAccount.
        yield* workspaces
          .send(ChangeRole.make({ workspaceId: ws, userId: editor, role: "owner" }))
          .pipe(Effect.provideService(CurrentActor, as("owner", owner)));
        yield* harness.control.drain;

        yield* accounts
          .send(CloseAccount.make({ userId: owner }))
          .pipe(Effect.provideService(CurrentActor, someone(owner)));
        yield* harness.control.drain;

        assert.deepStrictEqual(harness.holdCalls, [owner]);
        assert.deepStrictEqual(harness.closeCalls, [owner]);

        const accountAfterRetry = yield* accounts.get(Account.ref(owner));
        assert.deepStrictEqual(accountAfterRetry, { _tag: "Closed" });

        const closureOptionAfterRetry = yield* closure.get(Account.ref(owner));
        const closureAfterRetry = Option.getOrUndefined(closureOptionAfterRetry);
        assert.strictEqual(closureAfterRetry?._tag, "Closed");

        const wsAfterRetry = yield* workspaces.get(ws);
        assert.strictEqual(wsAfterRetry._tag, "Active");
        if (wsAfterRetry._tag === "Active") {
          assert.strictEqual(wsAfterRetry.members[owner], undefined);
          assert.strictEqual(wsAfterRetry.members[editor], "owner");
        }
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "concurrent member join on a solo workspace planned for deletion keeps the workspace and refuses without placing a legal hold",
    () => {
      let raceTriggered = false;
      let raceArmed = false;

      const harness = makeHarness({
        onWorkspaceRead: (workspaceId, workspaces) =>
          Effect.gen(function* () {
            if (!raceArmed || raceTriggered || workspaceId !== ws) return;
            raceTriggered = true;
            // After plan/1 plans ws for deletion as solo, an editor joins before DeleteWorkspace runs.
            yield* workspaces
              .send(AddMember.make({ workspaceId: ws, userId: editor, role: "editor" }))
              .pipe(Effect.provideService(CurrentActor, as("owner", owner)), Effect.orDie);
          }),
      });

      return Effect.gen(function* () {
        const founding = yield* Founding;
        const workspaces = yield* Workspace;
        const accounts = yield* Account;

        yield* founding
          .send(createWorkspace())
          .pipe(Effect.provideService(CurrentActor, someone(owner)));
        yield* harness.control.drain;

        raceArmed = true;
        yield* accounts
          .send(CloseAccount.make({ userId: owner }))
          .pipe(Effect.provideService(CurrentActor, someone(owner)));
        yield* harness.control.drain;

        assert.strictEqual(raceTriggered, true);
        assert.deepStrictEqual(harness.holdCalls, []);
        assert.deepStrictEqual(harness.forgetCalls, []);
        assert.deepStrictEqual(harness.closeCalls, []);

        const accountState = yield* accounts.get(Account.ref(owner));
        assert.deepStrictEqual(accountState, { _tag: "Open" });

        const wsState = yield* workspaces.get(ws);
        assert.strictEqual(wsState._tag, "Active");
        if (wsState._tag === "Active") {
          assert.deepStrictEqual(wsState.members, { [owner]: "owner", [editor]: "editor" });
        }
      }).pipe(Effect.provide(harness.layer));
    },
  );
});
