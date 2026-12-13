import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { grants } from "peal-domain-access/Grants";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { type Actor, member, person } from "peal-domain-shared/Actor";
import { joinGrants } from "peal-domain-shared/Grants";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { pealInMemory } from "../src/PealLive.ts";
import { slugOf } from "./accounts.ts";
import { actingAs } from "./support.ts";

// The access model's guarded reads, through its Api in process, as each
// actor: who may read a workspace's members, and its keys.
const ws = WorkspaceId.make("ws-access");
const owner = UserId.make("u-owner");
const viewer = UserId.make("u-viewer");
const table = joinGrants(grants);

const world = () => {
  const host = pealInMemory();
  return Layer.mergeAll(host.access, host.clients);
};

/** The access Api, called in process as `actor`. */
const as = (actor: Actor) =>
  AccessApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(AccessApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );

const setUp = Effect.gen(function* () {
  const founder = yield* as(person(owner, { _tag: "Session", secondFactor: false }));
  yield* founder.CreateWorkspace(
    { workspaceId: ws, name: "Synthetic", slug: slugOf(ws) },
    { consistency: "strong" },
  );
  const internal = yield* AccessInternalApi.Client;
  yield* internal.AddMember(
    { workspaceId: ws, userId: viewer, role: "viewer" },
    { consistency: "strong" },
  );
});

const flip = <A, E extends { readonly _tag: string }, R>(read: Effect.Effect<A, E, R>) =>
  read.pipe(
    Effect.flip,
    Effect.map((error) => error._tag),
  );

describe("the access model's reads", () => {
  it.live("every member reads the members; someone else may not", () =>
    Effect.gen(function* () {
      yield* setUp;
      const asViewer = yield* as(member(ws, table.viewer, viewer));
      const roster = yield* asViewer.Members.get(ws);
      assert.deepStrictEqual(roster?.members, { [owner]: "owner", [viewer]: "viewer" });
      const stranger = yield* as(member("ws-other", table.owner, "u-stranger"));
      const strangerError = yield* flip(stranger.Members.get(ws));
      assert.strictEqual(strangerError, "MissingPermission");
      const nobody = yield* as(person("u-nobody"));
      const nobodyError = yield* flip(nobody.Members.get(ws));
      assert.strictEqual(nobodyError, "MissingPermission");
    }).pipe(Effect.scoped, Effect.provide(world())),
  );

  it.live("only those with apiKey:read list the keys", () =>
    Effect.gen(function* () {
      yield* setUp;
      const asOwner = yield* as(member(ws, table.owner, owner));
      const ownerKeys = yield* asOwner.Keys.get(ws);
      assert.deepStrictEqual(ownerKeys, null);
      const asViewer = yield* as(member(ws, table.viewer, viewer));
      const viewerError = yield* flip(asViewer.Keys.get(ws));
      assert.strictEqual(viewerError, "MissingPermission");
    }).pipe(Effect.scoped, Effect.provide(world())),
  );
});
