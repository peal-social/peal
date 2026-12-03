import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Access, AccessHandlers } from "../src/Access.model.ts";
import { Erasure } from "../src/Erasure/Erasure.external.ts";
import { InvitationMail } from "../src/Invitation/InvitationMail.external.ts";
import { AddMember, MemberAdded } from "../src/Workspace/AddMember.command.ts";
import { Belongings } from "../src/Workspace/Belongings.query.ts";
import { IdClaimed, SlugClaimed } from "../src/Workspace/CreateWorkspace.command.ts";
import { IdClaim } from "../src/Workspace/IdClaim.aggregate.ts";
import { Oversight } from "../src/Workspace/Oversight.query.ts";
import { SlugClaim } from "../src/Workspace/SlugClaim.aggregate.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import { as, created, createWorkspace, editor, owner, slug, someone, ws } from "./fixtures.ts";

// What the server's staff read of workspaces and the people in them when
// someone asks for help. Synthetic ids only.

const story = Story.make(Access, { layer: AccessHandlers, stub: [InvitationMail, Erasure] });
const workspace = Workspace.ref(ws);

const made = [
  Story.clock("2026-11-30T10:00:00Z"),
  Story.provide(CurrentActor, someone(owner)),
  Story.when(createWorkspace()),
  Story.then(workspace, created),
  Story.then(SlugClaim.ref(slug), SlugClaimed.make({ workspaceId: ws })),
  Story.then(IdClaim.ref(ws), IdClaimed.make()),
  Story.when(AddMember.make({ workspaceId: ws, userId: editor, role: "editor" })),
  Story.then(workspace, MemberAdded.make({ userId: editor, role: "editor" })),
] as const;

describe("staff oversight of workspaces", () => {
  it.effect(
    "staff find a workspace by its id or its slug: its members' roles, never an invitation's address",
    () =>
      story(
        ...made,
        Story.provide(CurrentActor, staff("staff-7")),
        Story.query(
          Oversight,
          { workspaceId: ws },
          {
            _tag: "Active",
            name: "Studio",
            slug,
            members: { [owner]: "owner", [editor]: "editor" },
            twoStepRequired: false,
            invitations: 0,
          },
        ),
        Story.query(Oversight, { slug }, { _tag: "Active", workspaceId: ws }),
        Story.query(Oversight, { workspaceId: WorkspaceId.make("ws-none") }),
        Story.rejected(WorkspaceNotFound.make()),
        Story.query(Oversight, {}),
        Story.rejected(WorkspaceNotFound.make()),
      ),
  );

  it.effect("staff read the workspaces a person is in", () =>
    story(
      ...made,
      Story.provide(CurrentActor, staff("staff-7")),
      Story.query(Belongings, { userId: editor }, ({ workspaces }) => {
        assert.strictEqual(workspaces.length, 1);
        assert.strictEqual(workspaces[0]?.workspaceId, ws);
        assert.strictEqual(workspaces[0]?.role, "editor");
      }),
    ),
  );

  it.effect("a member, even the owner, reads neither", () =>
    story(
      ...made,
      Story.provide(CurrentActor, as("owner", owner)),
      Story.query(Oversight, { workspaceId: ws }),
      Story.rejected(StaffOnly.make()),
      Story.query(Belongings, { userId: editor }),
      Story.rejected(StaffOnly.make()),
    ),
  );
});
