import * as DateTime from "effect/DateTime";
import { type Actor, member, person } from "peal-domain-shared/Actor";
import type { Credential } from "peal-domain-shared/Credential";
import { joinGrants } from "peal-domain-shared/Grants";
import type { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { grants } from "../src/Grants.ts";
import { CreateKey, DigestClaimed, KeyCreated } from "../src/Key/CreateKey.command.ts";
import { KeyDigest } from "../src/Key/Digest.id.ts";
import { KeyId } from "../src/Key/Key.id.ts";
import { MemberAdded } from "../src/Workspace/AddMember.command.ts";
import { CreateWorkspace, WorkspaceCreated } from "../src/Workspace/CreateWorkspace.command.ts";
import { Slug } from "../src/Workspace/Slug.id.ts";

// Synthetic ids only.
export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const owner = UserId.make("u-owner");
export const admin = UserId.make("u-admin");
export const editor = UserId.make("u-editor");
export const viewer = UserId.make("u-viewer");

export const at = "2026-11-30T10:00:00Z";

/** This model's permissions by role, as the server's table holds them. */
export const table = joinGrants(grants);

export const inSession = (secondFactor = false): Credential => ({ _tag: "Session", secondFactor });

/** `userId` as a member of `workspaceId` in `role`, holding what the role holds. */
export const as = (
  role: Role,
  userId: string,
  via: Credential = inSession(),
  workspaceId: string = ws,
): Actor => member(workspaceId, table[role], userId, via);

export const someone = (userId: string, via: Credential = inSession()): Actor =>
  person(userId, via);

export const slug = Slug.make("studio");
export const otherSlug = Slug.make("studio-two");

/** The workspace `ws`, created by `owner` as "Studio", at `studio`. */
export const created = WorkspaceCreated.make({ owner, name: "Studio", slug });

/** Asks for the workspace `ws`, as "Studio", at `studio`. */
export const createWorkspace = (over: Partial<{ slug: Slug }> = {}) =>
  CreateWorkspace.make({ workspaceId: ws, name: "Studio", slug: over.slug ?? slug });

/** A workspace with an owner, an admin, an editor and a viewer. */
export const team = [
  created,
  MemberAdded.make({ userId: admin, role: "admin" }),
  MemberAdded.make({ userId: editor, role: "editor" }),
  MemberAdded.make({ userId: viewer, role: "viewer" }),
] as const;

export const keyId = KeyId.make("key_synthetic1");
export const otherKeyId = KeyId.make("key_synthetic2");
export const digest = KeyDigest.make(`synthetic-digest-${"0".repeat(26)}`);
export const otherDigest = KeyDigest.make(`synthetic-digest-${"1".repeat(26)}`);

export const createKey = (
  over: Partial<{
    keyId: KeyId;
    digest: KeyDigest;
    permissions: ReadonlyArray<string>;
    expiresAt: DateTime.Utc | null;
    workspaceId: WorkspaceId;
  }> = {},
) =>
  CreateKey.make({
    keyId: over.keyId ?? keyId,
    workspaceId: over.workspaceId ?? ws,
    name: "Publishing script",
    start: "peal_synt",
    digest: over.digest ?? digest,
    permissions: over.permissions ?? ["member:read"],
    expiresAt: over.expiresAt === undefined ? null : over.expiresAt,
  });

export const keyCreated = (
  over: Partial<{
    permissions: ReadonlyArray<string>;
    makerId: UserId;
    expiresAt: DateTime.Utc | null;
  }> = {},
) =>
  KeyCreated.make({
    workspaceId: ws,
    name: "Publishing script",
    start: "peal_synt",
    digest,
    permissions: over.permissions ?? ["member:read"],
    makerId: over.makerId ?? admin,
    expiresAt: over.expiresAt ?? null,
  });

export const claimed = DigestClaimed.make({ keyId });

export const inDays = (days: number) => DateTime.add(DateTime.makeUnsafe(at), { days });
