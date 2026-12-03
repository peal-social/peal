import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { type Actor, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Access, AccessHandlers } from "../src/Access.model.ts";
import { Erasure } from "../src/Erasure/Erasure.external.ts";
import { InvitationAccepted } from "../src/Invitation/AcceptInvitation.command.ts";
import { InvitationId } from "../src/Invitation/Invitation.id.ts";
import { InvitationMail } from "../src/Invitation/InvitationMail.external.ts";
import type { Belonging } from "../src/Workspace/Belonging.ts";
import { BySlug } from "../src/Workspace/BySlug.query.ts";
import { RoleChanged } from "../src/Workspace/ChangeRole.command.ts";
import { SlugChanged } from "../src/Workspace/ChangeSlug.command.ts";
import { SlugClaimed, WorkspaceCreated } from "../src/Workspace/CreateWorkspace.command.ts";
import { Memberships } from "../src/Workspace/Memberships.view.ts";
import { MemberRemoved } from "../src/Workspace/RemoveMember.command.ts";
import { WorkspaceRenamed } from "../src/Workspace/RenameWorkspace.command.ts";
import { TwoStepRequirementSet } from "../src/Workspace/RequireTwoStep.command.ts";
import { SlugClaim } from "../src/Workspace/SlugClaim.aggregate.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import { Workspaces } from "../src/Workspace/Workspaces.query.ts";
import { WorkspacesOf } from "../src/Workspace/WorkspacesOf.query.ts";
import {
  admin,
  as,
  editor,
  inSession,
  otherSlug,
  otherWs,
  owner,
  slug,
  someone,
  team,
  viewer,
  ws,
} from "./fixtures.ts";

const story = Story.make(Access, { layer: AccessHandlers, stub: [InvitationMail, Erasure] });

const acting = (actor: Actor) => Story.provide(CurrentActor, actor);
const workspace = Workspace.ref(ws);
const other = Workspace.ref(otherWs);
const stranger = UserId.make("u-stranger");

/** A second workspace, "Annex", where the editor of `ws` is the owner and the viewer an admin. */
const annex = [
  WorkspaceCreated.make({ owner: editor, name: "Annex", slug: otherSlug }),
  InvitationAccepted.make({
    invitationId: InvitationId.make("inv_synthetic1"),
    userId: viewer,
    role: "admin",
  }),
] as const;

const studio = (role: Belonging["role"], over: Partial<Belonging> = {}): Belonging => ({
  workspaceId: ws,
  name: "Studio",
  slug,
  role,
  twoStepRequired: false,
  ...over,
});
const annexAs = (role: Belonging["role"]): Belonging => ({
  workspaceId: otherWs,
  name: "Annex",
  slug: otherSlug,
  role,
  twoStepRequired: false,
});

/** Expects exactly these workspaces, in this order. */
const exactly =
  (expected: ReadonlyArray<Belonging>) =>
  (result: { readonly workspaces: ReadonlyArray<Belonging> }) =>
    assert.deepStrictEqual(result.workspaces, expected);

describe("a person's workspaces", () => {
  it.effect("a person lists theirs by name, each with their role; someone in none lists none", () =>
    story(
      Story.given(workspace, ...team),
      Story.given(other, ...annex),
      Story.view(Memberships, viewer, { workspaces: { [ws]: "viewer", [otherWs]: "admin" } }),
      acting(someone(viewer)),
      Story.query(Workspaces, {}, exactly([annexAs("admin"), studio("viewer")])),
      acting(someone(owner)),
      Story.query(Workspaces, {}, exactly([studio("owner")])),
      acting(someone(stranger)),
      Story.query(Workspaces, {}, exactly([])),
    ),
  );

  it.effect(
    "a member in their browser's session lists every workspace of theirs, not only the one they act in",
    () =>
      story(
        Story.given(workspace, ...team),
        Story.given(other, ...annex),
        acting(as("viewer", viewer, inSession(), otherWs)),
        Story.query(Workspaces, {}, exactly([annexAs("admin"), studio("viewer")])),
      ),
  );

  it.effect("an API key or an application acting in one workspace lists that one alone", () =>
    story(
      Story.given(workspace, ...team),
      Story.given(other, ...annex),
      acting(as("viewer", viewer, { _tag: "ApiKey", keyId: "key_synthetic1" })),
      Story.query(Workspaces, {}, exactly([studio("viewer")])),
      acting(as("viewer", viewer, { _tag: "OAuth", clientId: "synthetic-client" }, otherWs)),
      Story.query(Workspaces, {}, exactly([annexAs("admin")])),
    ),
  );

  it.effect(
    "a new role, a new name, a new slug and two-step verification show; a workspace left is gone",
    () =>
      story(
        Story.given(workspace, ...team),
        Story.given(other, ...annex),
        Story.given(
          workspace,
          RoleChanged.make({ userId: viewer, role: "editor" }),
          WorkspaceRenamed.make({ name: "Atelier" }),
          SlugChanged.make({ slug: otherSlug }),
          TwoStepRequirementSet.make({ required: true }),
        ),
        Story.given(other, MemberRemoved.make({ userId: viewer })),
        Story.view(Memberships, viewer, { workspaces: { [ws]: "editor" } }),
        acting(someone(viewer)),
        Story.query(
          Workspaces,
          {},
          exactly([studio("editor", { name: "Atelier", slug: otherSlug, twoStepRequired: true })]),
        ),
      ),
  );

  it.effect("staff and the server have no workspaces of their own", () =>
    story(
      Story.given(workspace, ...team),
      acting(staff("u-staff")),
      Story.query(Workspaces, {}),
      Story.rejected(NotSignedIn.make()),
    ),
  );

  it.effect("the server's own jobs read any person's workspaces", () =>
    story(
      Story.given(workspace, ...team),
      Story.given(other, ...annex),
      Story.query(WorkspacesOf, { userId: editor }, exactly([annexAs("owner"), studio("editor")])),
      Story.query(WorkspacesOf, { userId: admin }, exactly([studio("admin")])),
      Story.query(WorkspacesOf, { userId: stranger }, exactly([])),
    ),
  );
});

describe("a workspace by its slug", () => {
  const claimed = [
    Story.given(workspace, ...team),
    Story.given(SlugClaim.ref(slug), SlugClaimed.make({ workspaceId: ws })),
  ] as const;

  it.effect("a member finds it, with their role", () =>
    story(...claimed, acting(someone(editor)), Story.query(BySlug, { slug }, studio("editor"))),
  );

  it.effect("a slug the workspace left still finds it, with the slug it has now", () =>
    story(
      ...claimed,
      Story.given(workspace, SlugChanged.make({ slug: otherSlug })),
      Story.given(SlugClaim.ref(otherSlug), SlugClaimed.make({ workspaceId: ws })),
      acting(someone(viewer)),
      Story.query(BySlug, { slug }, studio("viewer", { slug: otherSlug })),
      Story.query(BySlug, { slug: otherSlug }, studio("viewer", { slug: otherSlug })),
    ),
  );

  it.effect("someone not in it, and a slug no workspace holds, are both not found", () =>
    story(
      ...claimed,
      acting(someone(stranger)),
      Story.query(BySlug, { slug }),
      Story.rejected(WorkspaceNotFound.make()),
      acting(someone(owner)),
      Story.query(BySlug, { slug: otherSlug }),
      Story.rejected(WorkspaceNotFound.make()),
    ),
  );

  it.effect("a member who left no longer finds it", () =>
    story(
      ...claimed,
      Story.given(workspace, MemberRemoved.make({ userId: viewer })),
      acting(someone(viewer)),
      Story.query(BySlug, { slug }),
      Story.rejected(WorkspaceNotFound.make()),
    ),
  );

  it.effect("a key of another workspace does not find it, even for one of its members", () =>
    story(
      ...claimed,
      Story.given(other, ...annex),
      acting(as("owner", editor, { _tag: "ApiKey", keyId: "key_synthetic1" }, otherWs)),
      Story.query(BySlug, { slug }),
      Story.rejected(WorkspaceNotFound.make()),
      acting(as("editor", editor, { _tag: "ApiKey", keyId: "key_synthetic2" })),
      Story.query(BySlug, { slug }, studio("editor")),
    ),
  );

  it.effect("staff are not someone signed in", () =>
    story(
      ...claimed,
      acting(staff("u-staff")),
      Story.query(BySlug, { slug }),
      Story.rejected(NotSignedIn.make()),
    ),
  );
});
