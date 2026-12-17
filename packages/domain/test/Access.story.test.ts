import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Redacted from "effect/Redacted";
import { Access, AccessHandlers } from "../src/access/Access.model.ts";
import { ApiKey } from "../src/access/ApiKey.aggregate.ts";
import {
  ApiKeyIssued,
  ApiKeyRevoked,
  EmptyKeyScopes,
  IssueApiKey,
  RevokeApiKey,
} from "../src/access/ApiKey.command.ts";
import { ErasureNotifier } from "../src/access/ErasureNotifier.external.ts";
import { Workspace } from "../src/access/Workspace.aggregate.ts";
import {
  AcceptInvitation,
  ChangeMemberRole,
  CreateWorkspace,
  EraseWorkspace,
  InvitationAccepted,
  InvitationId,
  InviteMember,
  LastOwnerRequired,
  MemberInvited,
  MemberRoleChanged,
  RemoveMember,
  RenameWorkspace,
  WorkspaceCreated,
  WorkspaceErased,
  WorkspaceRenamed,
} from "../src/access/Workspace.command.ts";
import { WorkspaceKeys } from "../src/access/WorkspaceKeys.view.ts";
import { WorkspaceMembers } from "../src/access/WorkspaceMembers.view.ts";
import { apiKeyMember, humanMember, person } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "../src/shared/Rejections.ts";

const story = Story.make(Access, {
  layer: AccessHandlers,
  stub: [ErasureNotifier],
});

const wsId = WorkspaceId.make("ws_acme");
const ownerId = UserId.make("usr_owner");
const editorId = UserId.make("usr_editor");
const wsRef = Workspace.ref(wsId);

describe("Access model", () => {
  it.effect("manages 3-role membership, preserves last owner, and notifies erasure cleanup", () =>
    story(
      Story.provide(CurrentActor, person(ownerId)),
      Story.when(
        new CreateWorkspace({
          name: "Peal Studio",
          ownerId,
          slug: "peal-studio",
          timeZone: TimeZone.make("America/New_York"),
          workspaceId: wsId,
        }),
      ),
      Story.then(
        wsRef,
        new WorkspaceCreated({
          name: "Peal Studio",
          ownerId,
          ownerSecondFactor: false,
          slug: "peal-studio",
          timeZone: TimeZone.make("America/New_York"),
          workspaceId: wsId,
        }),
      ),
      Story.replied({ workspaceId: wsId }),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(
        new InviteMember({
          email: "editor@example.com",
          invitationId: InvitationId.make("inv_1"),
          role: "editor",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        wsRef,
        new MemberInvited({
          email: "editor@example.com",
          invitationId: InvitationId.make("inv_1"),
          invitedBy: ownerId,
          role: "editor",
          workspaceName: "Peal Studio",
        }),
      ),
      // Unverified session cannot accept an invitation even if cmd.email matches
      Story.provide(
        CurrentActor,
        person(editorId, false, { email: "editor@example.com", emailVerified: false }),
      ),
      Story.when(
        new AcceptInvitation({
          email: "editor@example.com",
          invitationId: InvitationId.make("inv_1"),
          userId: editorId,
          workspaceId: wsId,
        }),
      ),
      Story.rejected(
        new Forbidden({
          reason: "A verified session email is required to accept a workspace invitation.",
        }),
      ),
      // Verified attacker session cannot hijack an invitation by spoofing cmd.email
      Story.provide(
        CurrentActor,
        person(editorId, false, { email: "attacker@example.com", emailVerified: true }),
      ),
      Story.when(
        new AcceptInvitation({
          email: "editor@example.com",
          invitationId: InvitationId.make("inv_1"),
          userId: editorId,
          workspaceId: wsId,
        }),
      ),
      Story.rejected(
        new Forbidden({ reason: "Invitation email does not match the accepting user." }),
      ),
      // Verified matching session email accepts the invitation cleanly
      Story.provide(
        CurrentActor,
        person(editorId, false, { email: "editor@example.com", emailVerified: true }),
      ),
      Story.when(
        new AcceptInvitation({
          email: "wrong@example.com",
          invitationId: InvitationId.make("inv_1"),
          userId: editorId,
          workspaceId: wsId,
        }),
      ),
      Story.rejected(
        new Forbidden({ reason: "Invitation email does not match the accepting user." }),
      ),
      Story.when(
        new AcceptInvitation({
          email: "editor@example.com",
          invitationId: InvitationId.make("inv_1"),
          userId: editorId,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        wsRef,
        new InvitationAccepted({
          email: "editor@example.com",
          invitationId: InvitationId.make("inv_1"),
          role: "editor",
          userId: editorId,
        }),
      ),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(new RemoveMember({ userId: ownerId, workspaceId: wsId })),
      Story.rejected(new LastOwnerRequired()),
      Story.when(new ChangeMemberRole({ role: "approver", userId: editorId, workspaceId: wsId })),
      Story.then(wsRef, new MemberRoleChanged({ role: "approver", userId: editorId })),
      Story.view(WorkspaceMembers, wsRef, {
        erased: false,
        members: { [editorId]: "approver", [ownerId]: "owner" },
      }),
      Story.provide(
        CurrentActor,
        apiKeyMember(wsId, ownerId, "owner", ApiKeyId.make("key_1"), ["workspace:write"]),
      ),
      Story.when(new EraseWorkspace({ workspaceId: wsId })),
      Story.rejected(new HumanSessionRequired({ action: "erase this workspace" })),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(new EraseWorkspace({ workspaceId: wsId })),
      Story.then(wsRef, new WorkspaceErased({ erasedBy: ownerId, workspaceId: wsId })),
      Story.call(ErasureNotifier.purgeWorkspace, { erasedBy: ownerId, workspaceId: wsId }),
      Story.succeed(ErasureNotifier.purgeWorkspace, { purged: true }),
      Story.view(WorkspaceMembers, wsRef, { erased: true }),
    ),
  );

  it.effect("issues and revokes scoped API keys for owners only", () => {
    const keyId = ApiKeyId.make("key_mcp_1");
    const keyRef = ApiKey.ref(keyId);

    return story(
      Story.provide(CurrentActor, humanMember(wsId, editorId, "editor")),
      Story.when(
        new IssueApiKey({
          apiKeyId: keyId,
          digest: Redacted.make("sha256_synthetic_digest"),
          label: "Agent key",
          prefix: "peal_live_syn",
          scopes: ["workspace:write"],
          workspaceId: wsId,
        }),
      ),
      Story.rejected(new Forbidden({ reason: "Only a workspace owner may issue an API key." })),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(
        new IssueApiKey({
          apiKeyId: keyId,
          digest: Redacted.make("sha256_synthetic_digest"),
          label: "Empty key",
          prefix: "peal_live_syn",
          scopes: [],
          workspaceId: wsId,
        }),
      ),
      Story.rejected(new EmptyKeyScopes()),
      Story.when(
        new IssueApiKey({
          apiKeyId: keyId,
          digest: Redacted.make("sha256_synthetic_digest"),
          label: "Claude Agent",
          prefix: "peal_live_syn",
          scopes: ["workspace:read", "workspace:write", "ads:propose"],
          workspaceId: wsId,
        }),
      ),
      Story.then(
        keyRef,
        new ApiKeyIssued({
          apiKeyId: keyId,
          createdBy: ownerId,
          digest: Redacted.make("sha256_synthetic_digest"),
          label: "Claude Agent",
          prefix: "peal_live_syn",
          scopes: ["workspace:read", "workspace:write", "ads:propose"],
          workspaceId: wsId,
        }),
      ),
      Story.replied({ apiKeyId: keyId }),
      Story.view(WorkspaceKeys, wsId, (view) => view.apiKeys[keyId]?.label === "Claude Agent"),
      Story.when(new RevokeApiKey({ apiKeyId: keyId, workspaceId: wsId })),
      Story.then(keyRef, new ApiKeyRevoked({ apiKeyId: keyId, workspaceId: wsId })),
      Story.view(WorkspaceKeys, wsId, { apiKeys: {} }),
    );
  });

  it.effect(
    "persists workspace slug changes on RenameWorkspace and preserves slug when omitted",
    () =>
      story(
        Story.provide(CurrentActor, person(ownerId)),
        Story.when(
          new CreateWorkspace({
            name: "Peal Studio",
            ownerId,
            slug: "peal-studio",
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          wsRef,
          new WorkspaceCreated({
            name: "Peal Studio",
            ownerId,
            ownerSecondFactor: false,
            slug: "peal-studio",
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.replied({ workspaceId: wsId }),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new RenameWorkspace({
            name: "Peal HQ",
            slug: "peal-hq",
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          wsRef,
          new WorkspaceRenamed({
            name: "Peal HQ",
            slug: "peal-hq",
            timeZone: TimeZone.make("UTC"),
          }),
        ),
        Story.view(WorkspaceMembers, wsRef, {
          name: "Peal HQ",
          slug: "peal-hq",
          timeZone: TimeZone.make("UTC"),
        }),
        // Omitting slug (e.g. timezone-only update) keeps the renamed slug intact
        Story.when(
          new RenameWorkspace({
            name: "Peal HQ",
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          wsRef,
          new WorkspaceRenamed({
            name: "Peal HQ",
            timeZone: TimeZone.make("America/New_York"),
          }),
        ),
        Story.view(WorkspaceMembers, wsRef, {
          name: "Peal HQ",
          slug: "peal-hq",
          timeZone: TimeZone.make("America/New_York"),
        }),
      ),
  );
});
