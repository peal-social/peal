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
import { startMemoryServer } from "./support/memory-server.ts";

type Store = OperationalStore["Service"];

const ws = "ws_order";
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
    yield* server.signIn("owner", owner, { id: ws, role: "owner" });
    yield* server.signIn("guest", guest);
    const created = yield* server.send("person", "CreateWorkspace", {
      name: "Order",
      ownerId: owner,
      slug: "order",
      timeZone: "UTC",
      workspaceId: ws,
    });
    expect(created.status).toBe(200);
    const email = `${guest}@peal.example`;

    return {
      ...server,
      accept: server.send("guest", "AcceptInvitation", {
        email,
        invitationId: "inv_guest",
        userId: guest,
        workspaceId: ws,
      }),
      invite: (role: WorkspaceRole) =>
        server
          .send("owner", "InviteMember", {
            email,
            invitationId: "inv_guest",
            role,
            workspaceId: ws,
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
      expect((yield* server.accept).status).toBe(200);
      const remove = server.send("owner", "RemoveMember", { userId: guest, workspaceId: ws });

      expect((yield* remove).status).toBe(500);
      expect((yield* server.store.getMembership(ws, guest))?.role).toBe("editor");
      failing = false;
      const again = yield* remove;

      expect(again.status).toBe(200);
      const membership = yield* server.store.getMembership(ws, guest);
      expect(membership).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.live("stays an owner's call", () =>
    Effect.gen(function* () {
      const server = yield* startWithStore(() => ({}));
      yield* server.invite("editor");
      expect((yield* server.accept).status).toBe(200);
      yield* server.signIn("guest", guest, { id: ws, role: "editor" });

      const refused = yield* server.send("guest", "RemoveMember", {
        userId: "usr_nobody",
        workspaceId: ws,
      });

      expect(refused.status).toBe(403);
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
      const batch = { reviewBatchId: "rvb_race", workspaceId: ws };

      const creating = yield* server
        .send("owner", "CreateReviewBatch", {
          ...batch,
          expiresAt: "2028-01-01T00:00:00.000Z",
          postIds: ["post_1"],
          title: "Review",
          tokenDigest: "digest_race",
        })
        .pipe(Effect.forkChild);
      yield* Deferred.await(createReady);
      const revoked = yield* server.send("owner", "RevokeReviewBatch", batch);
      const created = yield* Fiber.join(creating);

      expect([created.status, revoked.status]).toEqual([200, 200]);
      const link = yield* server.store.findVisitorTokenByHash("digest_race");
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

      const accepting = yield* server.accept.pipe(Effect.forkChild);
      yield* Deferred.await(addReady);
      const changed = yield* server.send("owner", "ChangeMemberRole", {
        role: "editor",
        userId: guest,
        workspaceId: ws,
      });
      const accepted = yield* Fiber.join(accepting);

      expect([accepted.status, changed.status]).toEqual([200, 200]);
      expect((yield* server.store.getMembership(ws, guest))?.role).toBe("editor");
    }).pipe(Effect.scoped),
  );
});
