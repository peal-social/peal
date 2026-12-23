import { describe, expect, it } from "@effect/vitest";
import type { WorkspaceRole } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import type { DirectoryMembers } from "../src/auth/DirectoryMembers.ts";
import { DirectoryMembersError, syncDirectoryMember } from "../src/auth/DirectoryMembers.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";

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
