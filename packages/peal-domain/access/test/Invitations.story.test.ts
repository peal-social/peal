import * as Domain from "@alchemy.run/domain";
import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Access, AccessHandlers } from "../src/Access.model.ts";
import { Erasure } from "../src/Erasure/Erasure.external.ts";
import { workspaceSteps } from "../src/Erasure/Step.ts";
import {
  AcceptInvitation,
  InvitationAccepted,
} from "../src/Invitation/AcceptInvitation.command.ts";
import { AddressDigest } from "../src/Invitation/AddressDigest.id.ts";
import { Addressee } from "../src/Invitation/Addressee.context.ts";
import { Allowance } from "../src/Invitation/Allowance.context.ts";
import { CancelInvitation } from "../src/Invitation/CancelInvitation.command.ts";
import { InvitationExpired } from "../src/Invitation/ExpireInvitation.command.ts";
import { InvitationId } from "../src/Invitation/Invitation.id.ts";
import { InvitationClaim } from "../src/Invitation/InvitationClaim.aggregate.ts";
import { InvitationMail } from "../src/Invitation/InvitationMail.external.ts";
import { InvitationNotFound } from "../src/Invitation/InvitationNotFound.rejection.ts";
import { Invitations } from "../src/Invitation/Invitations.view.ts";
import { InvitationsFor } from "../src/Invitation/InvitationsFor.view.ts";
import {
  InvitationCancelled,
  InvitationClaimed,
  InvitationSent,
  InvitationTaken,
  Invite,
  NoRoom,
} from "../src/Invitation/Invite.command.ts";
import { Invitee, inviteeSubject } from "../src/Invitation/Invitee.ts";
import { PendingInvitations } from "../src/Invitation/PendingInvitations.query.ts";
import { WrongInvitee } from "../src/Invitation/WrongInvitee.rejection.ts";
import { Bearer } from "../src/Key/Bearer.view.ts";
import { Key } from "../src/Key/Key.aggregate.ts";
import { KeyNotFound } from "../src/Key/KeyNotFound.rejection.ts";
import { RetireKey } from "../src/Key/RetireKey.command.ts";
import { KeyRevoked } from "../src/Key/RevokeKey.command.ts";
import { AlreadyMember, MemberAdded } from "../src/Workspace/AddMember.command.ts";
import { ChangeSlug, SlugChanged } from "../src/Workspace/ChangeSlug.command.ts";
import {
  SlugClaimed,
  SlugTaken,
  WorkspaceCreated,
} from "../src/Workspace/CreateWorkspace.command.ts";
import { DeleteWorkspace, WorkspaceDeleted } from "../src/Workspace/DeleteWorkspace.command.ts";
import { Members } from "../src/Workspace/Members.view.ts";
import { RenameWorkspace, WorkspaceRenamed } from "../src/Workspace/RenameWorkspace.command.ts";
import { SlugClaim } from "../src/Workspace/SlugClaim.aggregate.ts";
import { Standing } from "../src/Workspace/Standing.view.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import {
  admin,
  as,
  at,
  createWorkspace,
  digest,
  editor,
  inDays,
  keyCreated,
  keyId,
  otherKeyId,
  otherSlug,
  otherWs,
  owner,
  slug,
  someone,
  team,
  ws,
} from "./fixtures.ts";

const story = Story.make(Access, { layer: AccessHandlers, stub: [InvitationMail, Erasure] });

/**
 * A story whose handlers shred through a Vault that notes each subject it
 * shreds, and, once the story has run, which invitations' keys it shredded.
 */
const noting = () => {
  const shredded = new Set<string>();
  const vault = Layer.effect(
    Domain.Vault,
    Effect.map(Domain.Vault, (inner) => ({
      ...inner,
      shred: (subject: string) =>
        Effect.andThen(
          Effect.sync(() => shredded.add(subject)),
          inner.shred(subject),
        ),
    })),
  ).pipe(Layer.provide(Domain.VaultTest));
  return {
    story: Story.make(Access, {
      layer: AccessHandlers.pipe(Layer.provide(vault)),
      stub: [InvitationMail, Erasure],
    }),
    /** Asserts, after the story, whose keys were shredded and whose were not. */
    shreds: (ended: ReadonlyArray<InvitationId>, kept: ReadonlyArray<InvitationId> = []) =>
      Effect.sync(() => {
        for (const id of ended)
          assert.isTrue(shredded.has(inviteeSubject(id)), `the key of ${id} was shredded`);
        for (const id of kept)
          assert.isFalse(shredded.has(inviteeSubject(id)), `the key of ${id} was kept`);
      }),
  };
};

const acting = (actor: Actor) => Story.provide(CurrentActor, actor);
const allowing = (members: number | null) => Story.provide(Allowance, { members });
const workspace = Workspace.ref(ws);
const inv = InvitationId.make("inv_synthetic1");
const inv2 = InvitationId.make("inv_synthetic2");
const newcomer = UserId.make("u-newcomer");
const address = "newcomer@example.test";
// Synthetic keyed digests: the server computes them with its secret.
const newcomerDigest = AddressDigest.make("synthetic-digest-newcomer");
const otherDigest = AddressDigest.make("synthetic-digest-other");
const addressed = (digest: AddressDigest | null = newcomerDigest) =>
  Story.provide(Addressee, { digest });

/** The address as a client sends it: plain, for the invitation's own key. */
const plainFor = (invitationId: InvitationId, email = address) =>
  Invitee.plain(inviteeSubject(invitationId), email);

/** The address as the event holds it: sealed under the invitation's own key. */
const sealedFor = (invitationId: InvitationId, email = address) =>
  Domain.sealedInTest(Invitee, inviteeSubject(invitationId), email);

const sent = (
  over: Partial<{
    invitationId: InvitationId;
    email: string;
    digest: AddressDigest;
    role: "editor" | "owner" | "viewer";
  }> = {},
) =>
  InvitationSent.make({
    invitationId: over.invitationId ?? inv,
    invitee: sealedFor(over.invitationId ?? inv, over.email ?? address),
    addressDigest: over.digest ?? newcomerDigest,
    role: over.role ?? "editor",
    invitedBy: admin,
    expiresAt: inDays(7),
    workspaceName: "Studio",
  });

describe("a workspace's name and slug", () => {
  it.effect("a slug another workspace holds is refused at creation, and nothing is recorded", () =>
    story(
      Story.given(SlugClaim.ref(slug), SlugClaimed.make({ workspaceId: otherWs })),
      acting(someone(owner)),
      Story.when(createWorkspace()),
      Story.rejected(SlugTaken.make()),
      Story.then(workspace),
    ),
  );

  it.effect("an admin renames it; an editor may not", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("admin", admin)),
      Story.when(RenameWorkspace.make({ workspaceId: ws, name: "Studio North" })),
      Story.then(workspace, WorkspaceRenamed.make({ name: "Studio North" })),
      Story.replied({ name: "Studio North" }),
      Story.view(Members, workspace, { name: "Studio North" }),
      acting(as("editor", editor)),
      Story.when(RenameWorkspace.make({ workspaceId: ws, name: "Mine" })),
      Story.rejected(MissingPermission.make({ permission: "organization:update" })),
    ),
  );

  it.effect(
    "a new slug is claimed with the change; the old one stays the workspace's, which may take it back",
    () =>
      story(
        Story.given(SlugClaim.ref(slug), SlugClaimed.make({ workspaceId: ws })),
        Story.given(workspace, ...team),
        acting(as("owner", owner)),
        Story.when(ChangeSlug.make({ workspaceId: ws, slug: otherSlug })),
        Story.then(workspace, SlugChanged.make({ slug: otherSlug })),
        Story.then(SlugClaim.ref(otherSlug), SlugClaimed.make({ workspaceId: ws })),
        Story.replied({ slug: otherSlug }),
        Story.when(ChangeSlug.make({ workspaceId: ws, slug })),
        Story.then(workspace, SlugChanged.make({ slug })),
        Story.then(SlugClaim.ref(slug)),
      ),
  );

  it.effect("a slug another workspace holds is refused when changing", () =>
    story(
      Story.given(SlugClaim.ref(otherSlug), SlugClaimed.make({ workspaceId: otherWs })),
      Story.given(workspace, ...team),
      acting(as("owner", owner)),
      Story.when(ChangeSlug.make({ workspaceId: ws, slug: otherSlug })),
      Story.rejected(SlugTaken.make()),
      Story.then(workspace),
    ),
  );
});

describe("inviting", () => {
  it.effect(
    "an admin invites by address for seven days: the address is sealed under the invitation's key, and the email goes out",
    () =>
      story(
        Story.given(workspace, ...team),
        Story.clock(at),
        acting(as("admin", admin)),
        allowing(null),
        addressed(),
        Story.when(
          Invite.make({
            workspaceId: ws,
            invitationId: inv,
            invitee: plainFor(inv, "NewComer@Example.test"),
            role: "editor",
          }),
        ),
        Story.then(workspace, sent({ email: "NewComer@Example.test" })),
        Story.then(InvitationClaim.ref(inv), InvitationClaimed.make()),
        Story.replied({ invitationId: inv, expiresAt: inDays(7) }),
        Story.call(InvitationMail.send, {
          invitationId: inv,
          email: "NewComer@Example.test",
          workspaceName: "Studio",
          invitedBy: admin,
        }),
        Story.succeed(InvitationMail.send, undefined),
        // The views hold the digest, or the sealed address, never the address.
        Story.view(Invitations, inv, {
          _tag: "Pending",
          workspaceId: ws,
          addressDigest: newcomerDigest,
          role: "editor",
        }),
        Story.view(
          Members,
          workspace,
          (v) => v.invitations[inv]?.invitee.subject === inviteeSubject(inv),
        ),
        // What waits for the address, found by its digest.
        Story.view(InvitationsFor, newcomerDigest, {
          invitations: [{ invitationId: inv, workspaceName: "Studio" }],
        }),
        // Whoever may invite reads it opened.
        Story.query(
          PendingInvitations,
          { workspaceId: ws },
          {
            invitations: [
              {
                invitationId: inv,
                email: "NewComer@Example.test",
                role: "editor",
                invitedBy: admin,
                expiresAt: inDays(7),
              },
            ],
          },
        ),
      ),
  );

  it.effect("an address sealed under another key, or one that did not come plain, is refused", () =>
    story(
      Story.given(workspace, ...team),
      Story.clock(at),
      acting(as("admin", admin)),
      allowing(null),
      addressed(),
      Story.when(
        Invite.make({
          workspaceId: ws,
          invitationId: inv,
          invitee: plainFor(inv2),
          role: "editor",
        }),
      ),
      Story.rejected(WrongInvitee.make()),
      addressed(null),
      Story.when(
        Invite.make({ workspaceId: ws, invitationId: inv, invitee: plainFor(inv), role: "editor" }),
      ),
      Story.rejected(WrongInvitee.make()),
      Story.then(workspace),
    ),
  );

  it.effect("only who may invite reads the addresses invitations went to", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      acting(as("editor", editor)),
      Story.query(PendingInvitations, { workspaceId: ws }),
      Story.rejected(MissingPermission.make({ permission: "invitation:create" })),
    ),
  );

  it.effect("an editor may not invite, and only owners invite an owner", () =>
    story(
      Story.given(workspace, ...team),
      allowing(null),
      addressed(),
      acting(as("editor", editor)),
      Story.when(
        Invite.make({ workspaceId: ws, invitationId: inv, invitee: plainFor(inv), role: "viewer" }),
      ),
      Story.rejected(MissingPermission.make({ permission: "invitation:create" })),
      acting(as("admin", admin)),
      Story.when(
        Invite.make({ workspaceId: ws, invitationId: inv, invitee: plainFor(inv), role: "owner" }),
      ),
      Story.rejected(MissingPermission.make({ permission: "owner:manage" })),
      Story.then(workspace),
    ),
  );

  it.effect("pending invitations count against the plan's members", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      acting(as("admin", admin)),
      addressed(otherDigest),
      // Four members and one pending invitation fill a plan of five.
      allowing(5),
      Story.when(
        Invite.make({
          workspaceId: ws,
          invitationId: inv2,
          invitee: plainFor(inv2, "other@example.test"),
          role: "viewer",
        }),
      ),
      Story.rejected(NoRoom.make({ allowed: 5 })),
      Story.then(workspace),
    ),
  );

  it.effect(
    "a newer invitation to the same address, by its digest, replaces the pending one, whose key is shredded",
    () => {
      const { shreds, story } = noting();
      return story(
        Story.given(workspace, ...team, sent()),
        Story.clock(at),
        acting(as("admin", admin)),
        allowing(5),
        addressed(),
        Story.when(
          Invite.make({
            workspaceId: ws,
            invitationId: inv2,
            invitee: plainFor(inv2, "NEWCOMER@example.test"),
            role: "viewer",
          }),
        ),
        Story.then(
          workspace,
          InvitationCancelled.make({ invitationId: inv }),
          InvitationSent.make({
            invitationId: inv2,
            invitee: sealedFor(inv2, "NEWCOMER@example.test"),
            addressDigest: newcomerDigest,
            role: "viewer",
            invitedBy: admin,
            expiresAt: inDays(7),
            workspaceName: "Studio",
          }),
        ),
        Story.then(InvitationClaim.ref(inv2), InvitationClaimed.make()),
        Story.replied({ invitationId: inv2, expiresAt: inDays(7) }),
        Story.call(InvitationMail.send, { invitationId: inv2 }),
        Story.succeed(InvitationMail.send, undefined),
        Story.view(Invitations, inv, { _tag: "Closed" }),
      ).pipe(Effect.andThen(shreds([inv], [inv2])));
    },
  );

  it.effect("an id another invitation has is refused, and a missing workspace is not found", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      acting(as("admin", admin)),
      allowing(null),
      addressed(otherDigest),
      Story.when(
        Invite.make({
          workspaceId: ws,
          invitationId: inv,
          invitee: plainFor(inv, "other@example.test"),
          role: "viewer",
        }),
      ),
      Story.rejected(InvitationTaken.make()),
      acting(as("admin", admin, undefined, otherWs)),
      Story.when(
        Invite.make({
          workspaceId: otherWs,
          invitationId: inv2,
          invitee: plainFor(inv2),
          role: "viewer",
        }),
      ),
      Story.rejected(WorkspaceNotFound.make()),
    ),
  );

  it.effect(
    "another workspace cannot claim, overwrite, or shred an invitation id already used by this workspace",
    () => {
      const { shreds, story } = noting();
      const otherWorkspace = Workspace.ref(otherWs);
      return story(
        Story.given(workspace, ...team),
        Story.given(
          otherWorkspace,
          WorkspaceCreated.make({ owner, name: "Other Studio", slug: otherSlug }),
          MemberAdded.make({ userId: admin, role: "admin" }),
        ),
        Story.clock(at),
        allowing(null),
        acting(as("admin", admin, undefined, ws)),
        addressed(newcomerDigest),
        Story.when(
          Invite.make({
            workspaceId: ws,
            invitationId: inv,
            invitee: plainFor(inv, address),
            role: "editor",
          }),
        ),
        Story.then(workspace, sent()),
        Story.then(InvitationClaim.ref(inv), InvitationClaimed.make()),
        Story.call(InvitationMail.send, { invitationId: inv }),
        Story.succeed(InvitationMail.send, undefined),
        acting(as("admin", admin, undefined, otherWs)),
        addressed(otherDigest),
        Story.when(
          Invite.make({
            workspaceId: otherWs,
            invitationId: inv,
            invitee: plainFor(inv, "other@example.test"),
            role: "viewer",
          }),
        ),
        Story.rejected(InvitationTaken.make()),
        Story.then(otherWorkspace),
        Story.when(CancelInvitation.make({ workspaceId: otherWs, invitationId: inv })),
        Story.rejected(InvitationNotFound.make()),
        Story.view(Invitations, inv, {
          _tag: "Pending",
          workspaceId: ws,
          addressDigest: newcomerDigest,
          role: "editor",
        }),
        acting(as("admin", admin, undefined, ws)),
        Story.query(
          PendingInvitations,
          { workspaceId: ws },
          {
            invitations: [
              {
                invitationId: inv,
                email: address,
                role: "editor",
                invitedBy: admin,
                expiresAt: inDays(7),
              },
            ],
          },
        ),
      ).pipe(Effect.andThen(shreds([], [inv])));
    },
  );

  it.effect("a cancelled invitation id cannot be reused in the same workspace", () =>
    story(
      Story.given(workspace, ...team),
      Story.clock(at),
      acting(as("admin", admin)),
      allowing(null),
      addressed(),
      Story.when(
        Invite.make({
          workspaceId: ws,
          invitationId: inv,
          invitee: plainFor(inv, address),
          role: "editor",
        }),
      ),
      Story.then(workspace, sent()),
      Story.then(InvitationClaim.ref(inv), InvitationClaimed.make()),
      Story.call(InvitationMail.send, { invitationId: inv }),
      Story.succeed(InvitationMail.send, undefined),
      Story.when(CancelInvitation.make({ workspaceId: ws, invitationId: inv })),
      Story.then(workspace, InvitationCancelled.make({ invitationId: inv })),
      Story.view(Invitations, inv, { _tag: "Closed" }),
      addressed(otherDigest),
      Story.when(
        Invite.make({
          workspaceId: ws,
          invitationId: inv,
          invitee: plainFor(inv, "other@example.test"),
          role: "viewer",
        }),
      ),
      Story.rejected(InvitationTaken.make()),
      Story.then(workspace),
      Story.view(Invitations, inv, { _tag: "Closed" }),
    ),
  );

  it.effect(
    "an admin cancels a pending invitation, whose key is shredded; an unknown one is not found",
    () => {
      const { shreds, story } = noting();
      return story(
        Story.given(workspace, ...team, sent()),
        acting(as("admin", admin)),
        Story.when(CancelInvitation.make({ workspaceId: ws, invitationId: inv })),
        Story.then(workspace, InvitationCancelled.make({ invitationId: inv })),
        Story.view(Invitations, inv, { _tag: "Closed" }),
        Story.when(CancelInvitation.make({ workspaceId: ws, invitationId: inv })),
        Story.rejected(InvitationNotFound.make()),
      ).pipe(Effect.andThen(shreds([inv])));
    },
  );

  it.effect(
    "an invitation unanswered for seven days expires: its link stops working and its key is shredded",
    () => {
      const { shreds, story } = noting();
      return story(
        Story.given(workspace, ...team),
        Story.clock(at),
        acting(as("admin", admin)),
        allowing(null),
        addressed(),
        Story.when(
          Invite.make({
            workspaceId: ws,
            invitationId: inv,
            invitee: plainFor(inv),
            role: "editor",
          }),
        ),
        Story.then(workspace, sent()),
        Story.then(InvitationClaim.ref(inv), InvitationClaimed.make()),
        Story.call(InvitationMail.send, { invitationId: inv }),
        Story.succeed(InvitationMail.send, undefined),
        Story.advance("6 days"),
        Story.then(workspace),
        Story.view(Invitations, inv, (v) => v._tag === "Pending"),
        Story.advance("1 day"),
        Story.then(workspace, InvitationExpired.make({ invitationId: inv })),
        Story.view(Invitations, inv, { _tag: "Closed" }),
        Story.view(Members, workspace, (v) => v.invitations[inv] === undefined),
      ).pipe(Effect.andThen(shreds([inv])));
    },
  );

  it.effect("deleting the workspace ends its pending invitations, whose keys are shredded", () => {
    const { shreds, story } = noting();
    return story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      acting(as("owner", owner)),
      Story.when(DeleteWorkspace.make({ workspaceId: ws, name: "Studio" })),
      Story.then(
        workspace,
        InvitationCancelled.make({ invitationId: inv }),
        WorkspaceDeleted.make({ deletedBy: owner }),
      ),
      Story.view(Invitations, inv, { _tag: "Closed" }),
      // Its erasure runs as ever: every model answers.
      ...workspaceSteps.flatMap((step) => [
        Story.call(Erasure.erase, { step, workspaceId: ws }),
        Story.succeed(Erasure.erase, "done" as const),
      ]),
    ).pipe(Effect.andThen(shreds([inv])));
  });
});

describe("accepting an invitation", () => {
  it.effect(
    "the person it went to, by their address's digest, joins in its role; its key is shredded",
    () => {
      const { shreds, story } = noting();
      return story(
        Story.given(workspace, ...team, sent()),
        Story.clock(at),
        allowing(5),
        Story.when(
          AcceptInvitation.make({
            workspaceId: ws,
            invitationId: inv,
            userId: newcomer,
            addressDigest: newcomerDigest,
          }),
        ),
        Story.then(
          workspace,
          InvitationAccepted.make({ invitationId: inv, userId: newcomer, role: "editor" }),
        ),
        Story.view(
          Standing,
          workspace,
          (v) => v.members[newcomer] === "editor" && v.invitations[inv] === undefined,
        ),
        Story.view(Invitations, inv, { _tag: "Closed" }),
      ).pipe(Effect.andThen(shreds([inv])));
    },
  );

  it.effect("another address, an expired invitation or a cancelled one all read as not found", () =>
    story(
      Story.given(
        workspace,
        ...team,
        sent(),
        sent({ invitationId: inv2, email: "late@example.test", digest: otherDigest }),
      ),
      Story.given(workspace, InvitationCancelled.make({ invitationId: inv2 })),
      Story.clock(at),
      allowing(null),
      Story.when(
        AcceptInvitation.make({
          workspaceId: ws,
          invitationId: inv,
          userId: newcomer,
          addressDigest: otherDigest,
        }),
      ),
      Story.rejected(InvitationNotFound.make()),
      Story.when(
        AcceptInvitation.make({
          workspaceId: ws,
          invitationId: inv2,
          userId: newcomer,
          addressDigest: otherDigest,
        }),
      ),
      Story.rejected(InvitationNotFound.make()),
      Story.clock(DateTime.formatIso(inDays(8))),
      Story.when(
        AcceptInvitation.make({
          workspaceId: ws,
          invitationId: inv,
          userId: newcomer,
          addressDigest: newcomerDigest,
        }),
      ),
      Story.rejected(InvitationNotFound.make()),
      Story.then(workspace),
    ),
  );

  it.effect("a member already in, or a plan with no room, is refused", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      allowing(null),
      Story.when(
        AcceptInvitation.make({
          workspaceId: ws,
          invitationId: inv,
          userId: editor,
          addressDigest: newcomerDigest,
        }),
      ),
      Story.rejected(AlreadyMember.make()),
      allowing(4),
      Story.when(
        AcceptInvitation.make({
          workspaceId: ws,
          invitationId: inv,
          userId: newcomer,
          addressDigest: newcomerDigest,
        }),
      ),
      Story.rejected(NoRoom.make({ allowed: 4 })),
      Story.then(workspace),
    ),
  );
});

describe("retiring a key whose maker left", () => {
  it.effect("the server revokes it without a session; an unknown key is not found", () =>
    story(
      Story.given(Key.ref(keyId), keyCreated()),
      Story.when(RetireKey.make({ keyId })),
      Story.then(Key.ref(keyId), KeyRevoked.make({ workspaceId: ws, digest })),
      Story.replied({ revoked: true }),
      Story.view(Bearer, digest, { _tag: "Revoked" }),
      Story.when(RetireKey.make({ keyId })),
      Story.then(Key.ref(keyId)),
      Story.when(RetireKey.make({ keyId: otherKeyId })),
      Story.rejected(KeyNotFound.make({ keyId: otherKeyId })),
    ),
  );
});
