import { Account } from "./Account/Account.aggregate.ts";
import { Closing, ClosingLive } from "./Account/Closing.policy.ts";
import { ForgetAccount, ForgetAccountLive } from "./Account/ForgetAccount.saga.ts";
import { DropDigest } from "./Key/DropDigest.rewrite.ts";
import { DropKey } from "./Key/DropKey.rewrite.ts";
import { DropSlug } from "./Workspace/DropSlug.rewrite.ts";
import { DropWorkspace } from "./Workspace/DropWorkspace.rewrite.ts";
import { EraseWorkspace, EraseWorkspaceLive } from "./Workspace/EraseWorkspace.saga.ts";
import { Erasing, ErasingLive } from "./Workspace/Erasing.policy.ts";
import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Invitations } from "./Invitation/Invitations.view.ts";
import { Inviting, InvitingLive } from "./Invitation/Inviting.policy.ts";
import { Bearer } from "./Key/Bearer.view.ts";
import { Digest } from "./Key/Digest.aggregate.ts";
import { Issuance } from "./Key/Issuance.decision.ts";
import { Key } from "./Key/Key.aggregate.ts";
import { Keys, KeysLive } from "./Key/Keys.view.ts";
import { Founding } from "./Workspace/Founding.decision.ts";
import { BySlug, BySlugLive } from "./Workspace/BySlug.query.ts";
import { Members, MembersLive } from "./Workspace/Members.view.ts";
import { Memberships } from "./Workspace/Memberships.view.ts";
import { Reslugging } from "./Workspace/Reslugging.decision.ts";
import { SlugClaim } from "./Workspace/SlugClaim.aggregate.ts";
import { Standing } from "./Workspace/Standing.view.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";
import { Workspaces, WorkspacesLive } from "./Workspace/Workspaces.query.ts";
import { WorkspacesOf, WorkspacesOfLive } from "./Workspace/WorkspacesOf.query.ts";

/**
 * Who may act in each workspace: its name and slug, its members and their
 * roles, its invitations, its API keys, and its security. Sign-in itself
 * (accounts, sessions, passwords, second factors) is Better Auth's, in the
 * server; what Peal's own rules decide is here.
 */
export class Access extends Domain.Model(
  "Access",
  {
    aggregates: [Workspace, SlugClaim, Key, Digest, Account],
    decisions: [Founding, Reslugging, Issuance],
    views: [Members, Standing, Keys, Bearer, Invitations, Memberships],
    policies: [Inviting, Erasing, Closing],
    queries: [Workspaces, WorkspacesOf, BySlug],
    sagas: [EraseWorkspace, ForgetAccount],
    rewrites: [DropWorkspace, DropSlug, DropKey, DropDigest],
  },
  {
    description:
      "Each workspace's name and slug, its members and their roles, its invitations, its API keys and its security.",
  },
) {}

/**
 * Who may read each guarded view, the queries of a person's workspaces, and
 * the invitations' emails, which need the {@link InvitationMail} the server
 * provides, and the erasures of a workspace and of a closing account, which
 * need the {@link Erasure} it provides.
 */
export const AccessHandlers = Layer.mergeAll(
  MembersLive,
  KeysLive,
  InvitingLive,
  WorkspacesLive,
  WorkspacesOfLive,
  BySlugLive,
  ErasingLive,
  ClosingLive,
  EraseWorkspaceLive,
  ForgetAccountLive,
);
