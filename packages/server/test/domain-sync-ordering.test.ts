import { describe, expect, it } from "@effect/vitest";
import type { WorkspaceRole } from "@peal/shared/Roles";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { inAWeek, linkDigestIn, startMemoryServer } from "./support/memory-server.ts";

type Store = OperationalStore["Service"];

const testWorkspaceId = "ws_order";
const owner = "usr_owner";
const guest = "usr_guest";

const startWithStore = (override: (inner: Store) => Partial<Store>) =>
  Effect.gen(function* () {
    const server = yield* startMemoryServer({
      storeLayer: Layer.effect(
        OperationalStore,
        Effect.map(OperationalStore, (inner) => ({ ...inner, ...override(inner) })),
      ).pipe(Layer.provide(OperationalStoreMemory)),
    });
    yield* server.signIn("person", owner);
    yield* server.signIn("owner", owner, { id: testWorkspaceId, role: "owner" });
    yield* server.signIn("guest", guest);
    yield* server.createWorkspace("person", { id: testWorkspaceId, name: "Order", ownerId: owner });
    const email = `${guest}@peal.example`;

    return {
      ...server,
      accept: (commandId?: string) =>
        server.send(
          "guest",
          "AcceptInvitation",
          { email, invitationId: "inv_guest", userId: guest, workspaceId: testWorkspaceId },
          commandId,
        ),
      invite: (role: WorkspaceRole) =>
        server
          .send("owner", "InviteMember", {
            email,
            invitationId: "inv_guest",
            role,
            workspaceId: testWorkspaceId,
          })
          .pipe(Effect.map(({ status }) => expect(status).toBe(200))),
    };
  });

describe("removing a member again", () => {
  it.live("closes access that a failed sync left open, without a commandId", () =>
    Effect.gen(function* () {
      let failing = true;
      const server = yield* startWithStore((inner) => ({
        deleteMembership: (workspaceId, userId) =>
          Effect.suspend(() =>
            failing
              ? Effect.fail(new OperationalStoreError({ reason: "synthetic" }))
              : inner.deleteMembership(workspaceId, userId),
          ),
      }));
      yield* server.invite("editor");
      expect((yield* server.accept()).status).toBe(200);
      const remove = server.send("owner", "RemoveMember", {
        userId: guest,
        workspaceId: testWorkspaceId,
      });

      expect((yield* remove).status).toBe(500);
      expect((yield* server.store.getMembership(testWorkspaceId, guest))?.role).toBe("editor");
      failing = false;
      const again = yield* remove;

      expect(again.status).toBe(200);
      const membership = yield* server.store.getMembership(testWorkspaceId, guest);
      expect(membership).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.live("stays an owner's call", () =>
    Effect.gen(function* () {
      const server = yield* startWithStore(() => ({}));
      yield* server.invite("editor");
      expect((yield* server.accept()).status).toBe(200);
      yield* server.signIn("guest", guest, { id: testWorkspaceId, role: "editor" });

      const refused = yield* server.send("guest", "RemoveMember", {
        userId: "usr_nobody",
        workspaceId: testWorkspaceId,
      });

      expect(refused.status).toBe(403);
    }).pipe(Effect.scoped),
  );
});

describe("accepting an invitation again", () => {
  const startWithFailingAccept = Effect.gen(function* () {
    const store = { failing: false };
    const server = yield* startWithStore((inner) => ({
      upsertMembership: (membership) =>
        Effect.suspend(() =>
          store.failing
            ? Effect.fail(new OperationalStoreError({ reason: "synthetic" }))
            : inner.upsertMembership(membership),
        ),
    }));
    yield* server.invite("editor");
    store.failing = true;

    return { ...server, recover: Effect.sync(() => (store.failing = false)) };
  });

  it.live("lets the person in after a failed sync, under the same commandId", () =>
    Effect.gen(function* () {
      const server = yield* startWithFailingAccept;
      expect((yield* server.accept("accept_inv_guest")).status).toBe(500);
      const shutOut = yield* server.store.getMembership(testWorkspaceId, guest);
      expect(shutOut).toBeNull();
      yield* server.recover;

      const again = yield* server.accept("accept_inv_guest");

      expect(again.status).toBe(200);
      expect((yield* server.store.getMembership(testWorkspaceId, guest))?.role).toBe("editor");
    }).pipe(Effect.scoped),
  );

  it.live("says how to get in without a commandId, and that way works", () =>
    Effect.gen(function* () {
      const server = yield* startWithFailingAccept;
      const failed = yield* server.accept();
      expect(failed.status).toBe(500);
      expect(failed.text).toContain("ask an owner to remove you and invite you again");
      yield* server.recover;
      expect((yield* server.accept()).text).toContain("InvitationNotFound");

      const removed = yield* server.send("owner", "RemoveMember", {
        userId: guest,
        workspaceId: testWorkspaceId,
      });
      yield* server.invite("editor");

      expect(removed.status).toBe(200);
      expect((yield* server.accept()).status).toBe(200);
      expect((yield* server.store.getMembership(testWorkspaceId, guest))?.role).toBe("editor");
    }).pipe(Effect.scoped),
  );
});

describe("two commands synced at once", () => {
  it.live("a review link revoked while it is being created ends up revoked", () =>
    Effect.gen(function* () {
      const createReady = yield* Deferred.make<void>();
      const letCreateWrite = yield* Deferred.make<void>();
      const createWritten = yield* Deferred.make<void>();
      const server = yield* startWithStore((inner) => ({
        applyAtVersion: (mark, apply) => {
          const sync = inner.applyAtVersion(mark, apply);
          if (!mark.key.startsWith("ReviewBatch/")) {
            return sync;
          }

          return mark.version === 1
            ? Deferred.succeed(createReady, undefined).pipe(
                Effect.andThen(Deferred.await(letCreateWrite)),
                Effect.andThen(sync),
                Effect.ensuring(Deferred.succeed(createWritten, undefined)),
              )
            : Deferred.succeed(letCreateWrite, undefined).pipe(
                Effect.andThen(Deferred.await(createWritten)),
                Effect.andThen(sync),
              );
        },
      }));
      const batch = { reviewBatchId: "rvb_race", workspaceId: testWorkspaceId };

      const creating = yield* server
        .send("owner", "CreateReviewBatch", {
          ...batch,
          expiresAt: inAWeek(),
          postIds: ["post_1"],
          title: "Review",
        })
        .pipe(Effect.forkChild);
      yield* Deferred.await(createReady);
      const revoked = yield* server.send("owner", "RevokeReviewBatch", batch);
      const created = yield* Fiber.join(creating);

      expect([created.status, revoked.status]).toEqual([200, 200]);
      const linkDigest = yield* linkDigestIn(created.text);
      const link = yield* server.store.findVisitorTokenByHash(linkDigest);
      expect(link?.revoked).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.live("a role changed while its member is being added is the role they get", () =>
    Effect.gen(function* () {
      const addReady = yield* Deferred.make<void>();
      const roleSyncLooked = yield* Deferred.make<void>();
      let adding = false;
      const server = yield* startWithStore((inner) => ({
        applyAtVersion: (mark, apply) => {
          const sync = inner.applyAtVersion(mark, apply);
          if (!mark.key.endsWith(`/member/${guest}`) || adding) {
            return sync;
          }
          adding = true;

          return Deferred.succeed(addReady, undefined).pipe(
            Effect.andThen(Deferred.await(roleSyncLooked)),
            Effect.andThen(sync),
          );
        },
        getMembership: (workspaceId, userId) =>
          inner
            .getMembership(workspaceId, userId)
            .pipe(
              Effect.tap(() =>
                adding && userId === guest
                  ? Deferred.succeed(roleSyncLooked, undefined)
                  : Effect.void,
              ),
            ),
      }));
      yield* server.invite("owner");

      const accepting = yield* server.accept().pipe(Effect.forkChild);
      yield* Deferred.await(addReady);
      const changed = yield* server.send("owner", "ChangeMemberRole", {
        role: "editor",
        userId: guest,
        workspaceId: testWorkspaceId,
      });
      const accepted = yield* Fiber.join(accepting);

      expect([accepted.status, changed.status]).toEqual([200, 200]);
      expect((yield* server.store.getMembership(testWorkspaceId, guest))?.role).toBe("editor");
    }).pipe(Effect.scoped),
  );
});
