import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { type Actor, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Access, AccessHandlers } from "../src/Access.model.ts";
import { Erasure } from "../src/Erasure/Erasure.external.ts";
import { InvitationMail } from "../src/Invitation/InvitationMail.external.ts";
import { Bearer } from "../src/Key/Bearer.view.ts";
import { InvalidExpiry, KeyTaken, PermissionNotGrantable } from "../src/Key/CreateKey.command.ts";
import { Digest } from "../src/Key/Digest.aggregate.ts";
import { Key } from "../src/Key/Key.aggregate.ts";
import { KeyNotFound } from "../src/Key/KeyNotFound.rejection.ts";
import { Keys } from "../src/Key/Keys.view.ts";
import { KeyRevoked, RevokeKey } from "../src/Key/RevokeKey.command.ts";
import { AddMember, AlreadyMember, MemberAdded } from "../src/Workspace/AddMember.command.ts";
import { ChangeRole, RoleChanged } from "../src/Workspace/ChangeRole.command.ts";
import { WorkspaceExists } from "../src/Workspace/CreateWorkspace.command.ts";
import { IdClaimed, SlugClaimed } from "../src/Workspace/CreateWorkspace.command.ts";
import { IdClaim } from "../src/Workspace/IdClaim.aggregate.ts";
import { LastOwner } from "../src/Workspace/LastOwner.rejection.ts";
import { MemberNotFound } from "../src/Workspace/MemberNotFound.rejection.ts";
import { Members } from "../src/Workspace/Members.view.ts";
import { MemberRemoved, RemoveMember } from "../src/Workspace/RemoveMember.command.ts";
import {
  RequireTwoStep,
  SecondFactorRequired,
  TwoStepRequirementSet,
} from "../src/Workspace/RequireTwoStep.command.ts";
import { SlugClaim } from "../src/Workspace/SlugClaim.aggregate.ts";
import { Standing } from "../src/Workspace/Standing.view.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import {
  admin,
  as,
  at,
  claimed,
  created,
  createKey,
  createWorkspace,
  slug,
  digest,
  editor,
  inDays,
  inSession,
  keyCreated,
  keyId,
  otherDigest,
  otherKeyId,
  otherWs,
  owner,
  someone,
  team,
  viewer,
  ws,
} from "./fixtures.ts";

const story = Story.make(Access, { layer: AccessHandlers, stub: [InvitationMail, Erasure] });

const acting = (actor: Actor) => Story.provide(CurrentActor, actor);
const workspace = Workspace.ref(ws);
const key = Key.ref(keyId);
const newcomer = UserId.make("u-newcomer");

describe("creating a workspace", () => {
  it.effect("a person in their own session creates one and owns it", () =>
    story(
      acting(someone(owner)),
      Story.when(createWorkspace()),
      Story.then(workspace, created),
      Story.then(SlugClaim.ref(slug), SlugClaimed.make({ workspaceId: ws })),
      Story.then(IdClaim.ref(ws), IdClaimed.make()),
      Story.replied({ members: { [owner]: "owner" as const } }),
      Story.view(Members, workspace, {
        name: "Studio",
        slug,
        members: { [owner]: "owner" },
        invitations: {},
        twoStepRequired: false,
      }),
      Story.view(Standing, workspace, { members: { [owner]: "owner" }, twoStepRequired: false }),
    ),
  );

  it.effect("an id another workspace has is refused", () =>
    story(
      Story.given(workspace, created),
      acting(someone(admin)),
      Story.when(createWorkspace()),
      Story.rejected(WorkspaceExists.make()),
    ),
  );

  it.effect("never through a key, an application or staff acting as the person", () =>
    story(
      acting(as("owner", owner, { _tag: "ApiKey", keyId: "key_synthetic1" }, otherWs)),
      Story.when(createWorkspace()),
      Story.rejected(PersonRequired.make()),
      acting(someone(owner, { _tag: "OAuth", clientId: "peal-cli" })),
      Story.when(createWorkspace()),
      Story.rejected(PersonRequired.make()),
      acting(
        someone(owner, {
          _tag: "Session",
          secondFactor: false,
          impersonatedBy: UserId.make("u-staff"),
        }),
      ),
      Story.when(createWorkspace()),
      Story.rejected(PersonRequired.make()),
      Story.then(workspace),
    ),
  );

  it.effect("staff and the server are not someone signed in", () =>
    story(
      acting(staff("u-staff")),
      Story.when(createWorkspace()),
      Story.rejected(NotSignedIn.make()),
    ),
  );
});

describe("adding a member", () => {
  it.effect("adds a person in one role", () =>
    story(
      Story.given(workspace, created),
      Story.when(AddMember.make({ workspaceId: ws, userId: newcomer, role: "editor" })),
      Story.then(workspace, MemberAdded.make({ userId: newcomer, role: "editor" })),
      Story.replied({ members: { [owner]: "owner" as const, [newcomer]: "editor" as const } }),
    ),
  );

  it.effect("a member already is refused, and a workspace that does not exist", () =>
    story(
      Story.given(workspace, ...team),
      Story.when(AddMember.make({ workspaceId: ws, userId: viewer, role: "admin" })),
      Story.rejected(AlreadyMember.make()),
      Story.when(AddMember.make({ workspaceId: otherWs, userId: viewer, role: "admin" })),
      Story.rejected(WorkspaceNotFound.make()),
    ),
  );
});

describe("changing a role", () => {
  it.effect("an admin changes an editor's role; the same role again records nothing", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("admin", admin)),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: editor, role: "viewer" })),
      Story.then(workspace, RoleChanged.make({ userId: editor, role: "viewer" })),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: editor, role: "viewer" })),
      Story.then(workspace),
      Story.view(Standing, workspace, (v) => {
        if (v.members[editor] !== "viewer") throw new Error("the editor should be a viewer");
      }),
    ),
  );

  it.effect("a viewer may not, nor a member of another workspace", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("viewer", viewer)),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: editor, role: "admin" })),
      Story.rejected(MissingPermission.make({ permission: "member:update" })),
      acting(as("owner", owner, inSession(), otherWs)),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: editor, role: "admin" })),
      Story.rejected(MissingPermission.make({ permission: "member:update" })),
    ),
  );

  it.effect("only an owner makes someone an owner, or changes an owner's role", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("admin", admin)),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: admin, role: "owner" })),
      Story.rejected(MissingPermission.make({ permission: "owner:manage" })),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: owner, role: "viewer" })),
      Story.rejected(MissingPermission.make({ permission: "owner:manage" })),
      acting(as("owner", owner)),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: admin, role: "owner" })),
      Story.then(workspace, RoleChanged.make({ userId: admin, role: "owner" })),
      // With a second owner, the first may step down.
      Story.when(ChangeRole.make({ workspaceId: ws, userId: owner, role: "admin" })),
      Story.then(workspace, RoleChanged.make({ userId: owner, role: "admin" })),
    ),
  );

  it.effect("the last owner keeps their role", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("owner", owner)),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: owner, role: "admin" })),
      Story.rejected(LastOwner.make()),
    ),
  );

  it.effect("someone who is not a member is not found", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("owner", owner)),
      Story.when(ChangeRole.make({ workspaceId: ws, userId: newcomer, role: "viewer" })),
      Story.rejected(MemberNotFound.make({ userId: newcomer })),
    ),
  );
});

describe("removing a member", () => {
  it.effect("a member leaves, needing no permission", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("viewer", viewer)),
      Story.when(RemoveMember.make({ workspaceId: ws, userId: viewer })),
      Story.then(workspace, MemberRemoved.make({ userId: viewer })),
    ),
  );

  it.effect("an admin removes an editor; a viewer may remove no one else", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("viewer", viewer)),
      Story.when(RemoveMember.make({ workspaceId: ws, userId: editor })),
      Story.rejected(MissingPermission.make({ permission: "member:delete" })),
      acting(as("admin", admin)),
      Story.when(RemoveMember.make({ workspaceId: ws, userId: editor })),
      Story.then(workspace, MemberRemoved.make({ userId: editor })),
      Story.replied({
        members: {
          [owner]: "owner" as const,
          [admin]: "admin" as const,
          [viewer]: "viewer" as const,
        },
      }),
    ),
  );

  it.effect("removing an owner needs owner:manage, and the last owner stays", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("admin", admin)),
      Story.when(RemoveMember.make({ workspaceId: ws, userId: owner })),
      Story.rejected(MissingPermission.make({ permission: "owner:manage" })),
      acting(as("owner", owner)),
      Story.when(RemoveMember.make({ workspaceId: ws, userId: owner })),
      Story.rejected(LastOwner.make()),
    ),
  );

  it.effect("someone who is not a member is not found", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("admin", admin)),
      Story.when(RemoveMember.make({ workspaceId: ws, userId: newcomer })),
      Story.rejected(MemberNotFound.make({ userId: newcomer })),
    ),
  );
});

describe("requiring two-step verification", () => {
  it.effect(
    "an owner in person whose account has it requires it, then stops; the same again records nothing",
    () =>
      story(
        Story.given(workspace, ...team),
        acting(as("owner", owner, inSession(true))),
        Story.when(RequireTwoStep.make({ workspaceId: ws, required: true })),
        Story.then(workspace, TwoStepRequirementSet.make({ required: true })),
        Story.replied({ required: true }),
        Story.view(Standing, workspace, { twoStepRequired: true }),
        Story.when(RequireTwoStep.make({ workspaceId: ws, required: true })),
        Story.then(workspace),
        Story.when(RequireTwoStep.make({ workspaceId: ws, required: false })),
        Story.then(workspace, TwoStepRequirementSet.make({ required: false })),
      ),
  );

  it.effect(
    "an owner whose own account lacks it may not require it, and may stop requiring it",
    () =>
      story(
        Story.given(workspace, ...team, TwoStepRequirementSet.make({ required: true })),
        acting(as("owner", owner, inSession(false))),
        Story.when(RequireTwoStep.make({ workspaceId: ws, required: false })),
        Story.then(workspace, TwoStepRequirementSet.make({ required: false })),
        Story.when(RequireTwoStep.make({ workspaceId: ws, required: true })),
        Story.rejected(SecondFactorRequired.make()),
      ),
  );

  it.effect("never an admin, a key, or staff acting as the owner", () =>
    story(
      Story.given(workspace, ...team),
      acting(as("admin", admin, inSession(true))),
      Story.when(RequireTwoStep.make({ workspaceId: ws, required: true })),
      Story.rejected(MissingPermission.make({ permission: "organization:secure" })),
      acting(as("owner", owner, { _tag: "ApiKey", keyId })),
      Story.when(RequireTwoStep.make({ workspaceId: ws, required: true })),
      Story.rejected(PersonRequired.make()),
      acting(
        as("owner", owner, {
          _tag: "Session",
          secondFactor: true,
          impersonatedBy: UserId.make("u-staff"),
        }),
      ),
      Story.when(RequireTwoStep.make({ workspaceId: ws, required: true })),
      Story.rejected(PersonRequired.make()),
    ),
  );
});

describe("creating an API key", () => {
  it.effect(
    "an admin creates one holding what they hold; only its digest is kept, and the session finds it by it",
    () =>
      story(
        Story.clock(at),
        acting(as("admin", admin)),
        Story.when(createKey({ permissions: ["apiKey:read", "member:read", "member:read"] })),
        Story.then(key, keyCreated({ permissions: ["apiKey:read", "member:read"] })),
        Story.then(Digest.ref(digest), claimed),
        Story.replied({ keyId, start: "peal_synt" }),
        Story.view(Bearer, digest, {
          _tag: "Active",
          keyId,
          workspaceId: ws,
          permissions: ["apiKey:read", "member:read"],
          makerId: admin,
          expiresAt: null,
        }),
        Story.view(Keys, ws, (v) => {
          const listed = v.keys[keyId];
          if (listed === undefined || listed.revokedAt !== null || listed.start !== "peal_synt") {
            throw new Error("the key should be listed, active, by its start");
          }
        }),
      ),
  );

  it.effect("a key never holds what its maker does not, nor what only a person decides", () =>
    story(
      acting(as("admin", admin)),
      Story.when(createKey({ permissions: ["member:read", "organization:secure"] })),
      Story.rejected(PermissionNotGrantable.make({ permissions: ["organization:secure"] })),
      acting(as("owner", owner)),
      Story.when(createKey({ permissions: ["organization:secure", "owner:manage"] })),
      Story.rejected(
        PermissionNotGrantable.make({ permissions: ["organization:secure", "owner:manage"] }),
      ),
      Story.then(key),
    ),
  );

  it.effect("a member without apiKey:create may not", () =>
    story(
      acting(as("editor", editor)),
      Story.when(createKey()),
      Story.rejected(MissingPermission.make({ permission: "apiKey:create" })),
    ),
  );

  it.effect("it expires in the future, within 365 days, or never", () =>
    story(
      Story.clock(at),
      acting(as("admin", admin)),
      Story.when(createKey({ expiresAt: inDays(-1) })),
      Story.rejected(InvalidExpiry.make({ maxDays: 365 })),
      Story.when(createKey({ expiresAt: inDays(366) })),
      Story.rejected(InvalidExpiry.make({ maxDays: 365 })),
      Story.when(createKey({ expiresAt: inDays(365) })),
      Story.then(key, keyCreated({ expiresAt: inDays(365) })),
      Story.then(Digest.ref(digest), claimed),
    ),
  );

  it.effect("an id or a digest another key has is refused, and nothing is recorded", () =>
    story(
      Story.given(key, keyCreated()),
      Story.given(Digest.ref(digest), claimed),
      acting(as("admin", admin)),
      Story.when(createKey({ keyId: otherKeyId })),
      Story.rejected(KeyTaken.make()),
      Story.when(createKey({ digest: otherDigest })),
      Story.rejected(KeyTaken.make()),
      Story.then(Key.ref(otherKeyId)),
      Story.then(Digest.ref(otherDigest)),
    ),
  );
});

describe("revoking an API key", () => {
  it.effect(
    "an admin revokes it: the session no longer finds it, and the list says when; again changes nothing",
    () =>
      story(
        Story.given(key, keyCreated()),
        Story.given(Digest.ref(digest), claimed),
        acting(as("admin", admin)),
        Story.when(RevokeKey.make({ keyId })),
        Story.then(key, KeyRevoked.make({ workspaceId: ws, digest })),
        Story.replied({ revoked: true }),
        Story.view(Bearer, digest, { _tag: "Revoked" }),
        Story.view(Keys, ws, (v) => {
          if (v.keys[keyId]?.revokedAt === null)
            throw new Error("the list should say when it was revoked");
        }),
        Story.when(RevokeKey.make({ keyId })),
        Story.then(key),
        Story.replied({ revoked: true }),
      ),
  );

  it.effect("needs apiKey:delete in the key's workspace; a key no one has is not found", () =>
    story(
      Story.given(key, keyCreated()),
      acting(as("editor", editor)),
      Story.when(RevokeKey.make({ keyId })),
      Story.rejected(MissingPermission.make({ permission: "apiKey:delete" })),
      acting(as("owner", owner, inSession(), otherWs)),
      Story.when(RevokeKey.make({ keyId })),
      Story.rejected(MissingPermission.make({ permission: "apiKey:delete" })),
      Story.when(RevokeKey.make({ keyId: otherKeyId })),
      Story.rejected(KeyNotFound.make({ keyId: otherKeyId })),
    ),
  );
});
