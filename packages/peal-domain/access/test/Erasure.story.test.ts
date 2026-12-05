import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import type { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Access, AccessHandlers } from "../src/Access.model.ts";
import { Account } from "../src/Account/Account.aggregate.ts";
import {
  AccountClosed,
  AccountClosing,
  ClosureRefused,
  CloseAccount,
  NotYourAccount,
} from "../src/Account/CloseAccount.command.ts";
import { Closure } from "../src/Account/Closure.view.ts";
import { closingIdOf, ForgetAccount } from "../src/Account/ForgetAccount.saga.ts";
import { Erasure } from "../src/Erasure/Erasure.external.ts";
import { personSteps, workspaceSteps } from "../src/Erasure/Step.ts";
import { InvitationMail } from "../src/Invitation/InvitationMail.external.ts";
import { Digest } from "../src/Key/Digest.aggregate.ts";
import { Key } from "../src/Key/Key.aggregate.ts";
import { AddMember, MemberAdded } from "../src/Workspace/AddMember.command.ts";
import { ChangeRole, RoleChanged } from "../src/Workspace/ChangeRole.command.ts";
import { ChangeSlug, SlugChanged } from "../src/Workspace/ChangeSlug.command.ts";
import {
  CreateWorkspace,
  IdClaimed,
  SlugClaimed,
  WorkspaceCreated,
  WorkspaceExists,
} from "../src/Workspace/CreateWorkspace.command.ts";
import {
  DeleteWorkspace,
  NameMismatch,
  WorkspaceDeleted,
} from "../src/Workspace/DeleteWorkspace.command.ts";
import { EraseWorkspace } from "../src/Workspace/EraseWorkspace.saga.ts";
import { IdClaim } from "../src/Workspace/IdClaim.aggregate.ts";
import { MemberRemoved } from "../src/Workspace/RemoveMember.command.ts";
import { Slug } from "../src/Workspace/Slug.id.ts";
import { SlugClaim } from "../src/Workspace/SlugClaim.aggregate.ts";
import { Standing } from "../src/Workspace/Standing.view.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import {
  as,
  claimed,
  createKey,
  created,
  createWorkspace,
  digest,
  editor,
  inSession,
  keyCreated,
  keyId,
  otherSlug,
  otherWs,
  owner,
  slug,
  someone,
  ws,
} from "./fixtures.ts";

// A workspace deleted and an account closed, across every model through
// the `Erasure` external system: what sends first, a model that must wait
// asked again, access's own history removed last. Synthetic ids only.

const story = Story.make(Access, { layer: AccessHandlers, stub: [InvitationMail, Erasure] });
const acting = (actor: Actor) => Story.provide(CurrentActor, actor);
const workspace = Workspace.ref(ws);
const thirdSlug = Slug.make("studio-three");

/** The workspace made by its owner, with a key: through commands, so every view holds them. */
const made = [
  Story.clock("2026-11-30T10:00:00Z"),
  acting(someone(owner)),
  Story.when(createWorkspace()),
  Story.then(workspace, created),
  Story.then(SlugClaim.ref(slug), SlugClaimed.make({ workspaceId: ws })),
  Story.then(IdClaim.ref(ws), IdClaimed.make()),
  acting(as("owner", owner)),
  Story.when(createKey()),
  Story.then(Key.ref(keyId), keyCreated({ makerId: owner })),
  Story.then(Digest.ref(digest), claimed),
] as const;

/** Every model answering at once, from `from` on. */
const erasedFrom = (from: number) =>
  workspaceSteps
    .slice(from)
    .flatMap((step) => [
      Story.call(Erasure.erase, { step, workspaceId: ws }),
      Story.succeed(Erasure.erase, "done" as const),
    ]);

describe("deleting a workspace", () => {
  it.effect(
    "its owner, in person, typing its name: nobody acts in it, every model forgets it in order, a boost that may spend is waited for, then access forgets it",
    () =>
      story(
        ...made,
        Story.when(DeleteWorkspace.make({ workspaceId: ws, name: "Studio" })),
        Story.then(workspace, WorkspaceDeleted.make({ deletedBy: owner })),
        Story.replied({ deleted: true }),
        // From the next request, the session finds nobody in it.
        Story.view(Standing, workspace, { members: {} }),
        // Automations, publishing, and articles first: nothing is sent for the workspace any more.
        ...erasedFrom(0).slice(0, 6),
        // The ads may still spend: asked again a minute later, and nothing after them starts meanwhile.
        Story.call(Erasure.erase, { step: "ads", workspaceId: ws }),
        Story.succeed(Erasure.erase, "wait" as const),
        Story.advance("1 minute"),
        Story.call(Erasure.erase, { step: "ads", workspaceId: ws }),
        Story.succeed(Erasure.erase, "done" as const),
        ...erasedFrom(4),
        Story.saga(EraseWorkspace, ws, { _tag: "Completed", result: undefined }),
        // Its key, its digest, its slug and itself are gone.
        Story.state(Key.ref(keyId), { _tag: "Absent" }),
        Story.state(Digest.ref(digest), { _tag: "Free" }),
        Story.state(SlugClaim.ref(slug), { _tag: "Free" }),
        Story.state(workspace, { _tag: "Absent" }),
        // Its id is never a new workspace's, so nothing another model kept of it is found again.
        acting(someone(editor)),
        Story.when(createWorkspace({ slug: otherSlug })),
        Story.rejected(WorkspaceExists.make()),
      ),
  );

  it.effect(
    "every slug it held, its former ones too, is freed, so another workspace may take it",
    () =>
      story(
        ...made,
        Story.when(ChangeSlug.make({ workspaceId: ws, slug: otherSlug })),
        Story.then(workspace, SlugChanged.make({ slug: otherSlug })),
        Story.then(SlugClaim.ref(otherSlug), SlugClaimed.make({ workspaceId: ws })),
        Story.when(ChangeSlug.make({ workspaceId: ws, slug: thirdSlug })),
        Story.then(workspace, SlugChanged.make({ slug: thirdSlug })),
        Story.then(SlugClaim.ref(thirdSlug), SlugClaimed.make({ workspaceId: ws })),
        Story.when(DeleteWorkspace.make({ workspaceId: ws, name: "Studio" })),
        Story.then(workspace, WorkspaceDeleted.make({ deletedBy: owner })),
        ...erasedFrom(0),
        Story.saga(EraseWorkspace, ws, { _tag: "Completed", result: undefined }),
        Story.state(SlugClaim.ref(slug), { _tag: "Free" }),
        Story.state(SlugClaim.ref(otherSlug), { _tag: "Free" }),
        Story.state(SlugClaim.ref(thirdSlug), { _tag: "Free" }),
        acting(someone(editor)),
        Story.when(CreateWorkspace.make({ workspaceId: otherWs, name: "Studio Two", slug })),
        Story.then(
          Workspace.ref(otherWs),
          WorkspaceCreated.make({ owner: editor, name: "Studio Two", slug }),
        ),
        Story.then(IdClaim.ref(otherWs), IdClaimed.make()),
        Story.state(SlugClaim.ref(slug), { _tag: "Held", workspaceId: otherWs }),
      ),
  );

  it.effect("deleting it again records nothing, and starts no second erasure", () =>
    story(
      ...made,
      Story.when(DeleteWorkspace.make({ workspaceId: ws, name: "Studio" })),
      Story.then(workspace, WorkspaceDeleted.make({ deletedBy: owner })),
      Story.when(DeleteWorkspace.make({ workspaceId: ws, name: "Studio" })),
      Story.then(workspace),
      ...erasedFrom(0),
      Story.saga(EraseWorkspace, ws, { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect(
    "a name typed wrong, an API key, or a member who is not its owner deletes nothing",
    () =>
      story(
        ...made,
        Story.when(DeleteWorkspace.make({ workspaceId: ws, name: "Studi0" })),
        Story.rejected(NameMismatch.make()),
        acting(as("owner", owner, { _tag: "ApiKey", keyId: "key-1" })),
        Story.when(DeleteWorkspace.make({ workspaceId: ws, name: "Studio" })),
        Story.rejected(PersonRequired.make()),
        acting(as("admin", editor)),
        Story.when(DeleteWorkspace.make({ workspaceId: ws, name: "Studio" })),
        Story.rejected(MissingPermission.make({ permission: "organization:delete" })),
        Story.then(workspace),
      ),
  );
});

describe("closing an account", () => {
  /** The owner's workspace with an editor in it. */
  const shared = [
    ...made,
    Story.when(AddMember.make({ workspaceId: ws, userId: editor, role: "editor" })),
    Story.then(workspace, MemberAdded.make({ userId: editor, role: "editor" })),
  ] as const;

  it.effect(
    "a member of a workspace that stays: held first, leaves it, forgotten by every model there, then by sign-in",
    () =>
      story(
        ...shared,
        acting(someone(editor)),
        Story.when(CloseAccount.make({ userId: editor })),
        Story.then(Account.ref(editor), AccountClosing.make()),
        Story.replied({ closing: true }),
        // Under way until every model forgot them.
        Story.view(Closure, Account.ref(editor), { _tag: "Closing" }),
        Story.call(Erasure.hold, { userId: editor }),
        Story.succeed(Erasure.hold, undefined),
        Story.then(workspace, MemberRemoved.make({ userId: editor })),
        ...personSteps.flatMap((step) => [
          Story.call(Erasure.forget, { step, userId: editor, workspaceIds: [ws] }),
          Story.succeed(Erasure.forget, "done" as const),
        ]),
        Story.call(Erasure.close, { userId: editor }),
        Story.succeed(Erasure.close, undefined),
        Story.then(Account.ref(editor), AccountClosed.make()),
        Story.saga(ForgetAccount, closingIdOf(editor, 1), { _tag: "Completed", result: undefined }),
        Story.view(Closure, Account.ref(editor), { _tag: "Closed" }),
      ),
  );

  it.effect(
    "the only owner of a workspace others use cannot close: nothing is held or forgotten",
    () =>
      story(
        ...shared,
        acting(someone(owner)),
        Story.when(CloseAccount.make({ userId: owner })),
        Story.then(Account.ref(owner), AccountClosing.make()),
        Story.then(
          Account.ref(owner),
          ClosureRefused.make({ reason: "lastOwner", workspaceIds: [ws] }),
        ),
        Story.state(Account.ref(owner), { _tag: "Open" }),
        // The person reads why, and which workspaces need another owner first.
        Story.view(Closure, Account.ref(owner), {
          _tag: "Refused",
          reason: "lastOwner",
          workspaceIds: [ws],
        }),
        Story.then(workspace),
      ),
  );

  it.effect(
    "refused as the only owner, then asked again once another member owns it: the second closing runs, and closes",
    () =>
      story(
        ...shared,
        acting(someone(owner)),
        Story.when(CloseAccount.make({ userId: owner })),
        Story.then(Account.ref(owner), AccountClosing.make()),
        Story.then(
          Account.ref(owner),
          ClosureRefused.make({ reason: "lastOwner", workspaceIds: [ws] }),
        ),
        Story.saga(ForgetAccount, closingIdOf(owner, 1), { _tag: "Completed", result: undefined }),
        // The editor is made an owner too, and the person asks again.
        acting(as("owner", owner)),
        Story.when(ChangeRole.make({ workspaceId: ws, userId: editor, role: "owner" })),
        Story.then(workspace, RoleChanged.make({ userId: editor, role: "owner" })),
        acting(someone(owner)),
        Story.when(CloseAccount.make({ userId: owner })),
        Story.then(Account.ref(owner), AccountClosing.make()),
        Story.replied({ closing: true }),
        Story.call(Erasure.hold, { userId: owner }),
        Story.succeed(Erasure.hold, undefined),
        Story.then(workspace, MemberRemoved.make({ userId: owner })),
        ...personSteps.flatMap((step) => [
          Story.call(Erasure.forget, { step, userId: owner, workspaceIds: [ws] }),
          Story.succeed(Erasure.forget, "done" as const),
        ]),
        Story.call(Erasure.close, { userId: owner }),
        Story.succeed(Erasure.close, undefined),
        Story.then(Account.ref(owner), AccountClosed.make()),
        Story.saga(ForgetAccount, closingIdOf(owner, 3), { _tag: "Completed", result: undefined }),
        Story.view(Closure, Account.ref(owner), { _tag: "Closed" }),
      ),
  );

  it.effect("the only member of a workspace: it is deleted with the account, and erased", () =>
    story(
      ...made,
      acting(someone(owner)),
      Story.when(CloseAccount.make({ userId: owner })),
      Story.then(Account.ref(owner), AccountClosing.make()),
      Story.call(Erasure.hold, { userId: owner }),
      Story.succeed(Erasure.hold, undefined),
      Story.then(workspace, WorkspaceDeleted.make({ deletedBy: null })),
      ...personSteps.flatMap((step) => [
        Story.call(Erasure.forget, { step, userId: owner, workspaceIds: [] }),
        Story.succeed(Erasure.forget, "done" as const),
      ]),
      Story.call(Erasure.close, { userId: owner }),
      Story.succeed(Erasure.close, undefined),
      Story.then(Account.ref(owner), AccountClosed.make()),
      ...erasedFrom(0),
      Story.saga(EraseWorkspace, ws, { _tag: "Completed", result: undefined }),
      Story.state(workspace, { _tag: "Absent" }),
    ),
  );

  it.effect(
    "someone joins a workspace planned for deletion: it is kept, and the closing is refused while the person is its only owner",
    () =>
      story(
        ...made,
        acting(someone(owner)),
        Story.when(CloseAccount.make({ userId: owner })),
        Story.then(Account.ref(owner), AccountClosing.make()),
        Story.call(Erasure.hold, { userId: owner }),
        // While the hold is placed, the owner adds an editor.
        acting(as("owner", owner)),
        Story.when(AddMember.make({ workspaceId: ws, userId: editor, role: "editor" })),
        Story.then(workspace, MemberAdded.make({ userId: editor, role: "editor" })),
        Story.succeed(Erasure.hold, undefined),
        // Not deleted: read again, it is shared now, and its only owner cannot leave it.
        Story.then(
          Account.ref(owner),
          ClosureRefused.make({ reason: "lastOwner", workspaceIds: [ws] }),
        ),
        Story.saga(ForgetAccount, closingIdOf(owner, 1), { _tag: "Completed", result: undefined }),
        Story.state(Account.ref(owner), { _tag: "Open" }),
        Story.then(workspace),
      ),
  );

  it.effect("a workspace made while the account closes is deleted with it", () =>
    story(
      ...made,
      acting(someone(owner)),
      Story.when(CloseAccount.make({ userId: owner })),
      Story.then(Account.ref(owner), AccountClosing.make()),
      Story.call(Erasure.hold, { userId: owner }),
      // While the hold is placed, the person makes another workspace.
      Story.when(
        CreateWorkspace.make({ workspaceId: otherWs, name: "Studio Two", slug: otherSlug }),
      ),
      Story.then(
        Workspace.ref(otherWs),
        WorkspaceCreated.make({ owner, name: "Studio Two", slug: otherSlug }),
      ),
      Story.then(SlugClaim.ref(otherSlug), SlugClaimed.make({ workspaceId: otherWs })),
      Story.then(IdClaim.ref(otherWs), IdClaimed.make()),
      Story.succeed(Erasure.hold, undefined),
      Story.then(workspace, WorkspaceDeleted.make({ deletedBy: null })),
      Story.then(Workspace.ref(otherWs), WorkspaceDeleted.make({ deletedBy: null })),
      ...personSteps.flatMap((step) => [
        Story.call(Erasure.forget, { step, userId: owner, workspaceIds: [] }),
        Story.succeed(Erasure.forget, "done" as const),
      ]),
      Story.call(Erasure.close, { userId: owner }),
      Story.succeed(Erasure.close, undefined),
      Story.then(Account.ref(owner), AccountClosed.make()),
      Story.saga(ForgetAccount, closingIdOf(owner, 1), { _tag: "Completed", result: undefined }),
      // The two workspaces' erasures run side by side, each model asked about both.
      ...workspaceSteps.flatMap((step) => [
        Story.call("one", Erasure.erase, { step, workspaceId: ws }),
        Story.call("two", Erasure.erase, { step, workspaceId: otherWs }),
        Story.succeed("one", Erasure.erase, "done" as const),
        Story.succeed("two", Erasure.erase, "done" as const),
      ]),
      Story.state(workspace, { _tag: "Absent" }),
      Story.state(Workspace.ref(otherWs), { _tag: "Absent" }),
    ),
  );

  it.effect("a person closes only their own account, in their own session", () =>
    story(
      acting(someone(editor)),
      Story.when(CloseAccount.make({ userId: owner })),
      Story.rejected(NotYourAccount.make()),
      acting(someone(owner, { _tag: "ApiKey", keyId: "key-1" })),
      Story.when(CloseAccount.make({ userId: owner })),
      Story.rejected(PersonRequired.make()),
      acting(someone(owner, inSession())),
      Story.then(Account.ref(owner)),
    ),
  );
});
