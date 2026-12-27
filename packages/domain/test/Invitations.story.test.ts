import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import { Access, AccessHandlers } from "../src/access/Access.model.ts";
import { ErasureNotifier } from "../src/access/ErasureNotifier.external.ts";
import { MemberAddress } from "../src/access/MemberAddress.ts";
import { Workspace } from "../src/access/Workspace.aggregate.ts";
import {
  AcceptInvitation,
  CreateWorkspace,
  InvitationAccepted,
  InvitationId,
  InviteMember,
  MemberInvited,
  MemberRemoved,
  RemoveMember,
  WorkspaceCreated,
} from "../src/access/Workspace.command.ts";
import { WorkspaceMembers } from "../src/access/WorkspaceMembers.view.ts";
import { humanMember, person } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden } from "../src/shared/Rejections.ts";

const story = Story.make(Access, { layer: AccessHandlers, stub: [ErasureNotifier] });

const workspaceId = WorkspaceId.make("ws_invitations");
const ownerId = UserId.make("usr_owner");
const anaId = UserId.make("usr_ana");
const wsRef = Workspace.ref(workspaceId);
const email = "ana@peal.example";

const workspaceFields = {
  name: "Invitations",
  ownerId,
  slug: "invitations",
  timeZone: TimeZone.make("UTC"),
  workspaceId,
};

const asOwner = Story.provide(CurrentActor, humanMember(workspaceId, ownerId, "owner"));
const asAna = Story.provide(CurrentActor, person(anaId, false, { email, emailVerified: true }));

const invite = (id: string, to = email) =>
  [
    Story.when(
      new InviteMember({
        email: to,
        invitationId: InvitationId.make(id),
        role: "owner",
        workspaceId,
      }),
    ),
    Story.then(
      wsRef,
      new MemberInvited({
        email: to,
        invitationId: InvitationId.make(id),
        invitedBy: ownerId,
        role: "owner",
      }),
    ),
  ] as const;

const accept = (id: string) =>
  Story.when(
    new AcceptInvitation({
      email,
      invitationId: InvitationId.make(id),
      userId: anaId,
      workspaceId,
    }),
  );

const setUp = [
  Story.clock("2026-12-01T12:00:00Z"),
  Story.provide(CurrentActor, person(ownerId)),
  Story.when(new CreateWorkspace(workspaceFields)),
  Story.then(wsRef, new WorkspaceCreated(workspaceFields)),
  asOwner,
] as const;

describe("Invitations", () => {
  it.effect("stop working after 14 days, and can then be sent again", () =>
    story(
      ...setUp,
      ...invite("inv_1"),
      Story.view(WorkspaceMembers, wsRef, {
        invitations: {
          inv_1: { email, invitedAt: DateTime.makeUnsafe("2026-12-01T12:00:00Z"), role: "owner" },
        },
      }),
      Story.clock("2026-12-15T12:00:00Z"),
      asAna,
      accept("inv_1"),
      Story.rejected(
        new Forbidden({
          reason: "This invitation has expired. Ask a workspace owner for a new one.",
        }),
      ),
      asOwner,
      ...invite("inv_1"),
      // The same invitation again changes nothing while it is open.
      Story.clock("2026-12-29T11:59:59Z"),
      Story.when(
        new InviteMember({
          email,
          invitationId: InvitationId.make("inv_1"),
          role: "owner",
          workspaceId,
        }),
      ),
      Story.then(wsRef),
      asAna,
      accept("inv_1"),
      Story.then(
        wsRef,
        new InvitationAccepted({
          invitationId: InvitationId.make("inv_1"),
          role: "owner",
          userId: anaId,
          withdrawnInvitationIds: [],
        }),
      ),
    ),
  );

  it.effect("end with the person's others when they join, and when they leave", () =>
    story(
      ...setUp,
      ...invite("inv_1"),
      ...invite("inv_2", "Ana@Peal.example"),
      ...invite("inv_other", "ben@peal.example"),
      asAna,
      accept("inv_1"),
      Story.then(
        wsRef,
        new InvitationAccepted({
          invitationId: InvitationId.make("inv_1"),
          role: "owner",
          userId: anaId,
          withdrawnInvitationIds: [InvitationId.make("inv_2")],
        }),
      ),
      asOwner,
      ...invite("inv_3"),
      Story.provide(MemberAddress, { email: "ANA@peal.example" }),
      Story.when(new RemoveMember({ userId: anaId, workspaceId })),
      Story.then(
        wsRef,
        new MemberRemoved({
          userId: anaId,
          withdrawnInvitationIds: [InvitationId.make("inv_3")],
        }),
      ),
      Story.view(
        WorkspaceMembers,
        wsRef,
        (view) =>
          Object.keys(view.invitations).join() === "inv_other" &&
          Object.keys(view.members).join() === ownerId,
      ),
    ),
  );
});
