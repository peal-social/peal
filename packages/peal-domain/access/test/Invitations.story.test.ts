import { Erasure } from "../src/Erasure/Erasure.external.ts";
import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import type { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Access, AccessHandlers } from "../src/Access.model.ts";
import { AcceptInvitation, InvitationAccepted } from "../src/Invitation/AcceptInvitation.command.ts";
import { Allowance } from "../src/Invitation/Allowance.context.ts";
import { CancelInvitation } from "../src/Invitation/CancelInvitation.command.ts";
import { InvitationId } from "../src/Invitation/Invitation.id.ts";
import { InvitationMail } from "../src/Invitation/InvitationMail.external.ts";
import { InvitationNotFound } from "../src/Invitation/InvitationNotFound.rejection.ts";
import { Invitations } from "../src/Invitation/Invitations.view.ts";
import { InvitationsFor } from "../src/Invitation/InvitationsFor.view.ts";
import { InvitationCancelled, InvitationSent, InvitationTaken, Invite, NoRoom } from "../src/Invitation/Invite.command.ts";
import { Bearer } from "../src/Key/Bearer.view.ts";
import { Key } from "../src/Key/Key.aggregate.ts";
import { KeyNotFound } from "../src/Key/KeyNotFound.rejection.ts";
import { RetireKey } from "../src/Key/RetireKey.command.ts";
import { KeyRevoked } from "../src/Key/RevokeKey.command.ts";
import { AlreadyMember } from "../src/Workspace/AddMember.command.ts";
import { ChangeSlug, SlugChanged } from "../src/Workspace/ChangeSlug.command.ts";
import { SlugClaimed, SlugTaken } from "../src/Workspace/CreateWorkspace.command.ts";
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

const acting = (actor: Actor) => Story.provide(CurrentActor, actor);
const allowing = (members: number | null) => Story.provide(Allowance, { members });
const workspace = Workspace.ref(ws);
const inv = InvitationId.make("inv_synthetic1");
const inv2 = InvitationId.make("inv_synthetic2");
const newcomer = UserId.make("u-newcomer");
const address = "newcomer@example.test";

const sent = (over: Partial<{ invitationId: InvitationId; email: string; role: "editor" | "owner" | "viewer" }> = {}) =>
  new InvitationSent({
    invitationId: over.invitationId ?? inv,
    email: over.email ?? address,
    role: over.role ?? "editor",
    invitedBy: admin,
    expiresAt: inDays(7),
    workspaceName: "Studio",
  });

describe("a workspace's name and slug", () => {
  it.effect("a slug another workspace holds is refused at creation, and nothing is recorded", () =>
    story(
      Story.given(SlugClaim.ref(slug), new SlugClaimed({ workspaceId: otherWs })),
      acting(someone(owner)),
      Story.when(createWorkspace()),
      Story.rejected(new SlugTaken()),
      Story.then(workspace),
    ),
  );

  it.effect("an admin renames it; an editor may not", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("admin", admin)),
      Story.when(new RenameWorkspace({ workspaceId: ws, name: "Studio North" })),
      Story.then(workspace, new WorkspaceRenamed({ name: "Studio North" })),
      Story.replied({ name: "Studio North" }),
      Story.view(Members, workspace, { name: "Studio North" }),
      acting(as("editor", editor)),
      Story.when(new RenameWorkspace({ workspaceId: ws, name: "Mine" })),
      Story.rejected(new MissingPermission({ permission: "organization:update" })),
    ),
  );

  it.effect("a new slug is claimed with the change; the old one stays the workspace's, which may take it back", () =>
    story(
      Story.given(SlugClaim.ref(slug), new SlugClaimed({ workspaceId: ws })),
      Story.given(workspace, ...team),
      acting(as("owner", owner)),
      Story.when(new ChangeSlug({ workspaceId: ws, slug: otherSlug })),
      Story.then(workspace, new SlugChanged({ slug: otherSlug })),
      Story.then(SlugClaim.ref(otherSlug), new SlugClaimed({ workspaceId: ws })),
      Story.replied({ slug: otherSlug }),
      Story.when(new ChangeSlug({ workspaceId: ws, slug })),
      Story.then(workspace, new SlugChanged({ slug })),
      Story.then(SlugClaim.ref(slug)),
    ),
  );

  it.effect("a slug another workspace holds is refused when changing", () =>
    story(
      Story.given(SlugClaim.ref(otherSlug), new SlugClaimed({ workspaceId: otherWs })),
      Story.given(workspace, ...team),
      acting(as("owner", owner)),
      Story.when(new ChangeSlug({ workspaceId: ws, slug: otherSlug })),
      Story.rejected(new SlugTaken()),
      Story.then(workspace),
    ),
  );
});

describe("inviting", () => {
  it.effect("an admin invites by address for seven days, and the email goes out", () =>
    story(
      Story.given(workspace, ...team),
      Story.clock(at),
      acting(as("admin", admin)),
      allowing(null),
      Story.when(new Invite({ workspaceId: ws, invitationId: inv, email: "NewComer@Example.test", role: "editor" })),
      Story.then(workspace, sent()),
      Story.replied({ invitationId: inv, expiresAt: inDays(7) }),
      Story.call(InvitationMail.send, { invitationId: inv, email: address, workspaceName: "Studio", invitedBy: admin }),
      Story.succeed(InvitationMail.send, undefined),
      Story.view(Invitations, inv, { _tag: "Pending", workspaceId: ws, email: address, role: "editor" }),
      Story.view(Members, workspace, (v) => v.invitations[inv]?.email === address),
      // What waits for the address, found by the address in any case.
      Story.view(InvitationsFor, address, { invitations: [{ invitationId: inv, workspaceName: "Studio" }] }),
    ),
  );

  it.effect("an editor may not invite, and only owners invite an owner", () =>
    story(
      Story.given(workspace, ...team),
      allowing(null),
      acting(as("editor", editor)),
      Story.when(new Invite({ workspaceId: ws, invitationId: inv, email: address, role: "viewer" })),
      Story.rejected(new MissingPermission({ permission: "invitation:create" })),
      acting(as("admin", admin)),
      Story.when(new Invite({ workspaceId: ws, invitationId: inv, email: address, role: "owner" })),
      Story.rejected(new MissingPermission({ permission: "owner:manage" })),
      Story.then(workspace),
    ),
  );

  it.effect("pending invitations count against the plan's members", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      acting(as("admin", admin)),
      // Four members and one pending invitation fill a plan of five.
      allowing(5),
      Story.when(new Invite({ workspaceId: ws, invitationId: inv2, email: "other@example.test", role: "viewer" })),
      Story.rejected(new NoRoom({ allowed: 5 })),
      Story.then(workspace),
    ),
  );

  it.effect("a newer invitation to the same address replaces the pending one", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      acting(as("admin", admin)),
      allowing(5),
      Story.when(new Invite({ workspaceId: ws, invitationId: inv2, email: address, role: "viewer" })),
      Story.then(
        workspace,
        new InvitationCancelled({ invitationId: inv }),
        new InvitationSent({
          invitationId: inv2,
          email: address,
          role: "viewer",
          invitedBy: admin,
          expiresAt: inDays(7),
          workspaceName: "Studio",
        }),
      ),
      Story.replied({ invitationId: inv2, expiresAt: inDays(7) }),
      Story.call(InvitationMail.send, { invitationId: inv2 }),
      Story.succeed(InvitationMail.send, undefined),
      Story.view(Invitations, inv, { _tag: "Closed" }),
    ),
  );

  it.effect("an id another invitation has is refused, and a missing workspace is not found", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      acting(as("admin", admin)),
      allowing(null),
      Story.when(new Invite({ workspaceId: ws, invitationId: inv, email: "other@example.test", role: "viewer" })),
      Story.rejected(new InvitationTaken()),
      acting(as("admin", admin, undefined, otherWs)),
      Story.when(new Invite({ workspaceId: otherWs, invitationId: inv2, email: address, role: "viewer" })),
      Story.rejected(new WorkspaceNotFound()),
    ),
  );

  it.effect("an admin cancels a pending invitation; an unknown one is not found", () =>
    story(
      Story.given(workspace, ...team, sent()),
      acting(as("admin", admin)),
      Story.when(new CancelInvitation({ workspaceId: ws, invitationId: inv })),
      Story.then(workspace, new InvitationCancelled({ invitationId: inv })),
      Story.view(Invitations, inv, { _tag: "Closed" }),
      Story.when(new CancelInvitation({ workspaceId: ws, invitationId: inv })),
      Story.rejected(new InvitationNotFound()),
    ),
  );
});

describe("accepting an invitation", () => {
  it.effect("the person it went to joins in its role", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      allowing(5),
      Story.when(new AcceptInvitation({ workspaceId: ws, invitationId: inv, userId: newcomer, email: "NEWCOMER@example.test" })),
      Story.then(workspace, new InvitationAccepted({ invitationId: inv, userId: newcomer, role: "editor" })),
      Story.view(Standing, workspace, (v) => v.members[newcomer] === "editor" && v.invitations[inv] === undefined),
      Story.view(Invitations, inv, { _tag: "Closed" }),
    ),
  );

  it.effect("another address, an expired invitation or a cancelled one all read as not found", () =>
    story(
      Story.given(workspace, ...team, sent(), sent({ invitationId: inv2, email: "late@example.test" })),
      Story.given(workspace, new InvitationCancelled({ invitationId: inv2 })),
      Story.clock(at),
      allowing(null),
      Story.when(new AcceptInvitation({ workspaceId: ws, invitationId: inv, userId: newcomer, email: "someone@example.test" })),
      Story.rejected(new InvitationNotFound()),
      Story.when(new AcceptInvitation({ workspaceId: ws, invitationId: inv2, userId: newcomer, email: "late@example.test" })),
      Story.rejected(new InvitationNotFound()),
      Story.clock(DateTime.formatIso(inDays(8))),
      Story.when(new AcceptInvitation({ workspaceId: ws, invitationId: inv, userId: newcomer, email: address })),
      Story.rejected(new InvitationNotFound()),
      Story.then(workspace),
    ),
  );

  it.effect("a member already in, or a plan with no room, is refused", () =>
    story(
      Story.given(workspace, ...team, sent()),
      Story.clock(at),
      allowing(null),
      Story.when(new AcceptInvitation({ workspaceId: ws, invitationId: inv, userId: editor, email: address })),
      Story.rejected(new AlreadyMember()),
      allowing(4),
      Story.when(new AcceptInvitation({ workspaceId: ws, invitationId: inv, userId: newcomer, email: address })),
      Story.rejected(new NoRoom({ allowed: 4 })),
      Story.then(workspace),
    ),
  );
});

describe("retiring a key whose maker left", () => {
  it.effect("the server revokes it without a session; an unknown key is not found", () =>
    story(
      Story.given(Key.ref(keyId), keyCreated()),
      Story.when(new RetireKey({ keyId })),
      Story.then(Key.ref(keyId), new KeyRevoked({ workspaceId: ws, digest })),
      Story.replied({ revoked: true }),
      Story.view(Bearer, digest, { _tag: "Revoked" }),
      Story.when(new RetireKey({ keyId })),
      Story.then(Key.ref(keyId)),
      Story.when(new RetireKey({ keyId: otherKeyId })),
      Story.rejected(new KeyNotFound({ keyId: otherKeyId })),
    ),
  );
});
