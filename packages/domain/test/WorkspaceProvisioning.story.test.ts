import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { Access, AccessHandlers } from "../src/access/Access.model.ts";
import { ErasureNotifier } from "../src/access/ErasureNotifier.external.ts";
import { MemberAddress } from "../src/access/MemberAddress.ts";
import { Workspace } from "../src/access/Workspace.aggregate.ts";
import {
  ChangeMemberRole,
  CreateWorkspace,
  MemberProvisioned,
  MemberRemoved,
  MemberRoleChanged,
  ProvisionMember,
  RemoveMember,
  WorkspaceCreated,
  WorkspaceNotActive,
} from "../src/access/Workspace.command.ts";
import { WorkspaceMembers } from "../src/access/WorkspaceMembers.view.ts";
import { humanMember, person, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden } from "../src/shared/Rejections.ts";

const story = Story.make(Access, { layer: AccessHandlers, stub: [ErasureNotifier] });

const wsId = WorkspaceId.make("ws_directory");
const ownerId = UserId.make("usr_owner");
const memberId = UserId.make("usr_directory_member");
const wsRef = Workspace.ref(wsId);
const provision = new ProvisionMember({ role: "editor", userId: memberId, workspaceId: wsId });

const workspaceFields = {
  name: "Directory",
  ownerId,
  slug: "directory",
  timeZone: TimeZone.make("UTC"),
  workspaceId: wsId,
};

const createWorkspace = [
  Story.provide(CurrentActor, person(ownerId)),
  Story.when(new CreateWorkspace(workspaceFields)),
  Story.then(wsRef, new WorkspaceCreated(workspaceFields)),
] as const;

describe("Directory-provisioned members", () => {
  it.effect("lists a provisioned member the owner can demote and remove", () =>
    story(
      ...createWorkspace,
      Story.provide(CurrentActor, system("scim-provisioning")),
      Story.when(provision),
      Story.then(wsRef, new MemberProvisioned({ role: "editor", userId: memberId })),
      Story.view(WorkspaceMembers, wsRef, {
        members: { [memberId]: "editor", [ownerId]: "owner" },
      }),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(new ChangeMemberRole({ role: "approver", userId: memberId, workspaceId: wsId })),
      Story.then(wsRef, new MemberRoleChanged({ role: "approver", userId: memberId })),
      // A later directory sync keeps the role the owner chose.
      Story.provide(CurrentActor, system("scim-provisioning")),
      Story.when(provision),
      Story.then(wsRef),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.provide(MemberAddress, { email: null }),
      Story.when(new RemoveMember({ userId: memberId, workspaceId: wsId })),
      Story.then(wsRef, new MemberRemoved({ userId: memberId, withdrawnInvitationIds: [] })),
    ),
  );

  it.effect("is reserved for the directory sync and needs an active workspace", () =>
    story(
      Story.provide(CurrentActor, system("scim-provisioning")),
      Story.when(provision),
      Story.rejected(new WorkspaceNotActive()),
      ...createWorkspace,
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(provision),
      Story.rejected(
        new Forbidden({ reason: "Only system workers may provision workspace members." }),
      ),
    ),
  );
});
