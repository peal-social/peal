import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { startMemoryServer } from "./support/memory-server.ts";

const workspaceId = "ws_recovery";
const owner = "usr_owner";
const guest = "usr_guest";

const guestRow = {
  email: `${guest}@peal.example`,
  mfaEnabled: false,
  name: "Guest",
  role: "editor" as const,
  userId: guest,
  workspaceId,
};

const removeGuest = { userId: guest, workspaceId };

/** A workspace with an owner, and calls to let a guest in as an editor. */
const startWorkspace = (options?: Parameters<typeof startMemoryServer>[0]) =>
  Effect.gen(function* () {
    const server = yield* startMemoryServer(options);
    yield* server.signIn("person", owner);
    yield* server.signIn("owner", owner, { id: workspaceId, role: "owner" });
    yield* server.signIn("guest", guest);
    yield* server.createWorkspace("person", { id: workspaceId, name: "Recovery", ownerId: owner });

    return {
      ...server,
      letGuestIn: (invitationId: string) =>
        Effect.gen(function* () {
          const invitation = { email: guestRow.email, invitationId, workspaceId };
          yield* server.send("owner", "InviteMember", { ...invitation, role: "editor" });
          const accepted = yield* server.send("guest", "AcceptInvitation", {
            ...invitation,
            userId: guest,
          });
          expect(accepted.status).toBe(200);
        }),
    };
  });

describe("a committed change while the views are late", () => {
  it.live("reaches the operational records before a strong command waits for its views", () =>
    Effect.gen(function* () {
      // Nothing reaches a view until the test drains the queue.
      const server = yield* startWorkspace({ runtime: { manual: true } });
      yield* server.letGuestIn("inv_1");
      yield* server.runtime.control.drain;

      const removing = yield* server
        .post("/v1/RemoveMember", {
          body: JSON.stringify({ consistency: "strong", input: removeGuest }),
          token: "owner",
        })
        .pipe(Effect.forkChild);
      const membership = yield* server.store.getMembership(workspaceId, guest).pipe(
        Effect.repeat({
          schedule: Schedule.spaced("20 millis"),
          times: 50,
          until: (found) => found === null,
        }),
      );

      expect(membership).toBeNull();
      expect(removing.pollUnsafe()).toBeUndefined();
      yield* server.runtime.control.drain;
      const removed = yield* Fiber.join(removing);
      expect(removed.status).toBe(200);
    }).pipe(Effect.scoped),
  );
});

describe("removing what was put back without the domain", () => {
  it.live("closes a member's access again", () =>
    Effect.gen(function* () {
      const server = yield* startWorkspace();
      yield* server.letGuestIn("inv_1");
      expect((yield* server.send("owner", "RemoveMember", removeGuest)).status).toBe(200);
      yield* server.store.upsertMembership(guestRow);

      const again = yield* server.send("owner", "RemoveMember", removeGuest);

      expect(again.status).toBe(200);
      const membership = yield* server.store.getMembership(workspaceId, guest);
      expect(membership).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.live("deletes a media record again", () =>
    Effect.gen(function* () {
      const server = yield* startWorkspace();
      const media = { mediaId: "med_1", workspaceId };
      const file = { byteSize: 100, contentType: "image/png" as const, fileName: "a.png" };
      const objectKey = `workspaces/${workspaceId}/media/med_1/a.png`;
      yield* server.send("owner", "ReserveMediaUpload", {
        ...media,
        ...file,
        storageKey: objectKey,
      });
      expect((yield* server.send("owner", "DeleteMediaAsset", media)).status).toBe(200);
      yield* server.store.saveMediaAsset({
        ...file,
        createdAtIso: "2026-12-20T00:00:00.000Z",
        mediaAssetId: "med_1",
        objectKey,
        publicUrl: "https://cdn.peal.example/a.png",
        workspaceId,
      });

      expect((yield* server.send("owner", "DeleteMediaAsset", media)).status).toBe(200);
      const asset = yield* server.store.getMediaAsset(workspaceId, "med_1");
      expect(asset).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.live("leaves a member who joined again alone when an old removal is resent", () =>
    Effect.gen(function* () {
      const server = yield* startWorkspace();
      yield* server.letGuestIn("inv_1");
      const remove = server.send("owner", "RemoveMember", removeGuest, "remove");
      const first = yield* remove;
      yield* server.letGuestIn("inv_2");

      const resent = yield* remove;

      expect(resent).toEqual(first);
      expect((yield* server.store.getMembership(workspaceId, guest))?.role).toBe("editor");
    }).pipe(Effect.scoped),
  );
});

describe("a workspace whose first records could not be written", () => {
  it.live("is answered with a warning that sending it again creates another one", () =>
    Effect.gen(function* () {
      const server = yield* startMemoryServer({
        storeLayer: Layer.effect(
          OperationalStore,
          Effect.map(OperationalStore, (inner) => ({
            ...inner,
            upsertMembership: () => Effect.fail(new OperationalStoreError({ reason: "synthetic" })),
          })),
        ).pipe(Layer.provide(OperationalStoreMemory)),
      });
      yield* server.signIn("person", owner);
      const created = yield* server.send("person", "CreateWorkspace", {
        name: "Recovery",
        ownerId: owner,
        slug: "recovery",
        timeZone: "UTC",
      });

      expect(created.status).toBe(500);
      expect(created.text).toContain("Without a commandId, sending it again creates another");
      expect(created.text).not.toContain("synthetic");
    }).pipe(Effect.scoped),
  );
});

describe("a file registered under a key Peal cannot use", () => {
  it.live("is answered with what to correct, not with advice to resend", () =>
    Effect.gen(function* () {
      const server = yield* startWorkspace();
      const reserve = (mediaId: string, storageKey: string) =>
        server.send("owner", "ReserveMediaUpload", {
          byteSize: 100,
          contentType: "image/png",
          fileName: "a.png",
          mediaId,
          storageKey,
          workspaceId,
        });

      const refused = yield* reserve("med_1", "uploads/a.png");
      const corrected = yield* reserve("med_2", `workspaces/${workspaceId}/media/med_2/a.png`);

      expect(refused.status).toBe(403);
      expect(refused.text).toContain("storageKey");
      expect(refused.text).toContain(`workspaces/${workspaceId}/`);
      expect(refused.text).not.toContain("same request");
      expect(corrected.status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("is answered the same way when the id already names an uploaded file", () =>
    Effect.gen(function* () {
      const server = yield* startWorkspace();
      const uploaded = {
        byteSize: 100,
        contentType: "image/png",
        createdAtIso: "2026-12-20T00:00:00.000Z",
        fileName: "a.png",
        mediaAssetId: "med_1",
        objectKey: `workspaces/${workspaceId}/media/med_1/a.png`,
        publicUrl: "https://cdn.peal.example/a.png",
        workspaceId,
      };
      yield* server.store.saveMediaAsset(uploaded);

      const reserve = server.send(
        "owner",
        "ReserveMediaUpload",
        {
          byteSize: 9,
          contentType: "image/png",
          fileName: "b.png",
          mediaId: "med_1",
          storageKey: `workspaces/${workspaceId}/media/med_1/b.png`,
          workspaceId,
        },
        "reserve",
      );
      const refused = yield* reserve;
      const resent = yield* reserve;

      for (const answer of [refused, resent]) {
        expect(answer.status).toBe(422);
        expect(answer.text).toContain("names another file");
        expect(answer.text).not.toContain("same request");
      }
      const kept = yield* server.store.getMediaAsset(workspaceId, "med_1");
      expect(kept).toEqual(uploaded);

      const media = { mediaId: "med_1", workspaceId };
      expect((yield* server.send("owner", "DeleteMediaAsset", media)).status).toBe(200);
      yield* reserve;
      const afterDelete = yield* server.store.getMediaAsset(workspaceId, "med_1");
      expect(afterDelete).toBeNull();
    }).pipe(Effect.scoped),
  );
});
