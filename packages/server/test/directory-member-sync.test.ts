import { describe, expect, it } from "@effect/vitest";
import type { WorkspaceRole } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import type { DirectoryMembers } from "../src/auth/DirectoryMembers.ts";
import {
  adoptDirectoryMembers,
  DirectoryMembersError,
  makeDirectoryMembers,
  syncDirectoryMember,
} from "../src/auth/DirectoryMembers.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";

const WORKSPACE = "ws_sync";

const person = {
  email: "person@directory.example",
  name: "Directory Name",
  userId: "usr_person",
  workspaceId: WORKSPACE,
};

/** A workspace's own member list, with a moment for an owner to act right after someone is added. */
const makeMembers = (listed: Map<string, WorkspaceRole>, afterProvision: Effect.Effect<void>) => {
  const members: DirectoryMembers = {
    provision: ({ role, userId }) =>
      Effect.sync(() => {
        if (!listed.has(userId)) {
          listed.set(userId, role);
        }
      }).pipe(Effect.andThen(afterProvision)),
    remove: ({ userId }) => Effect.sync(() => void listed.delete(userId)),
    roleOf: ({ userId }) => Effect.sync(() => listed.get(userId) ?? null),
  };

  return members;
};

describe("Syncing one person from a directory", () => {
  for (const known of [false, true]) {
    it.effect(
      `keeps what an owner changes meanwhile about ${known ? "a member" : "someone new"}`,
      () =>
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const row = store.getMembership(WORKSPACE, person.userId);
          const seed = Effect.fn(function* (listed: Map<string, WorkspaceRole>) {
            yield* store.deleteMembership(WORKSPACE, person.userId);
            if (known) {
              listed.set(person.userId, "editor");
              yield* store.upsertMembership({
                ...person,
                mfaEnabled: false,
                name: "Earlier Name",
                role: "editor",
              });
            }
          });

          // As the domain sync does it: the change is applied to a row that is already there.
          const promoted = new Map<string, WorkspaceRole>();
          yield* seed(promoted);
          const promote = Effect.gen(function* () {
            promoted.set(person.userId, "approver");
            const current = yield* row;
            if (current !== null) {
              yield* store.upsertMembership({ ...current, role: "approver" });
            }
          }).pipe(Effect.orDie);
          yield* syncDirectoryMember(store, makeMembers(promoted, promote), person);
          const kept = yield* row;
          expect(kept).toMatchObject({ name: "Directory Name", role: "approver" });

          const removed = new Map<string, WorkspaceRole>();
          yield* seed(removed);
          const remove = Effect.sync(() => removed.delete(person.userId)).pipe(
            Effect.andThen(store.deleteMembership(WORKSPACE, person.userId)),
            Effect.orDie,
          );
          yield* syncDirectoryMember(store, makeMembers(removed, remove), person);
          const gone = yield* row;
          expect(gone).toBeNull();
        }).pipe(Effect.provide(OperationalStoreMemory)),
    );
  }

  it.effect("does not give back the role of a membership that ended", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const row = store.getMembership(WORKSPACE, person.userId);
      // The workspace removed its owner, but the row that grants access is still there.
      const leftOver = store.upsertMembership({ ...person, mfaEnabled: false, role: "owner" });

      const synced = new Map<string, WorkspaceRole>();
      yield* leftOver;
      const joined = yield* syncDirectoryMember(store, makeMembers(synced, Effect.void), person);
      expect(joined).toBe(true);
      expect(synced.get(person.userId)).toBe("editor");
      const afterSync = yield* row;
      expect(afterSync?.role).toBe("editor");

      const adopted = new Map<string, WorkspaceRole>();
      yield* leftOver;
      yield* adoptDirectoryMembers(makeMembers(adopted, Effect.void), [person]);
      expect(adopted.get(person.userId)).toBe("editor");
      const afterAdoption = yield* row;
      expect(afterAdoption?.role).toBe("editor");
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect("leaves the row of an owner the workspace lists alone at startup", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const listed = new Map<string, WorkspaceRole>([[person.userId, "owner"]]);
      yield* store.upsertMembership({ ...person, mfaEnabled: true, role: "owner" });
      yield* adoptDirectoryMembers(makeMembers(listed, Effect.void), [person]);
      const row = yield* store.getMembership(WORKSPACE, person.userId);
      expect(row).toMatchObject({ mfaEnabled: true, role: "owner" });
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect("gives someone the workspace already lists the role it lists", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const listed = new Map<string, WorkspaceRole>([[person.userId, "approver"]]);
      yield* syncDirectoryMember(store, makeMembers(listed, Effect.void), person);
      expect((yield* store.getMembership(WORKSPACE, person.userId))?.role).toBe("approver");
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect("grants nothing when the workspace refuses the person", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const refused = new DirectoryMembersError({ conflict: true, reason: "Not active." });
      const members: DirectoryMembers = {
        ...makeMembers(new Map(), Effect.void),
        provision: () => Effect.fail(refused),
      };
      const failure = yield* syncDirectoryMember(store, members, person).pipe(Effect.flip);
      const row = yield* store.getMembership(WORKSPACE, person.userId);
      expect(failure).toBe(refused);
      expect(row).toBeNull();
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );
});

describe("Adding someone to a workspace that isn't there", () => {
  it.effect("is a conflict the directory can report, not a failure to try again", () =>
    Effect.gen(function* () {
      const infra = Layer.mergeAll(
        AuthServiceMemory,
        MailerMemory,
        MediaStorageMemory,
        OperationalStoreMemory,
        PostHogServiceMemory,
        ServerConfigTest(),
      );

      const externals = Layer.mergeAll(
        SessionLive,
        ErasureCascadeLive,
        ReconnectAlertsLive,
        makePaymentProviderMemory().layer,
        makePublishDispatcherMemory().layer,
        makeAdExecutorMemory().layer,
      ).pipe(Layer.provide(infra));

      // Built in the scope of the test, because the members keep using it.
      const runtime = yield* Layer.build(
        makePealRuntimeInMemory({ manual: true }).layer.pipe(
          Layer.provideMerge(externals),
          Layer.provideMerge(infra),
        ),
      );
      const members = yield* makeDirectoryMembers.pipe(Effect.provideContext(runtime));

      const failure = yield* members
        .provision({ role: "editor", userId: person.userId, workspaceId: "ws_missing" })
        .pipe(Effect.flip);

      expect(failure).toEqual(
        new DirectoryMembersError({
          conflict: true,
          reason: "This workspace is no longer active.",
        }),
      );
    }).pipe(Effect.scoped),
  );
});
