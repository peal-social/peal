import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Account } from "./Account/Account.aggregate.ts";
import { Closing, ClosingLive } from "./Account/Closing.policy.ts";
import { Closure, ClosureLive } from "./Account/Closure.view.ts";
import { ForgetAccount, ForgetAccountLive } from "./Account/ForgetAccount.saga.ts";
import { InvitationClaim } from "./Invitation/InvitationClaim.aggregate.ts";
import { Invitations } from "./Invitation/Invitations.view.ts";
import { InvitationsFor } from "./Invitation/InvitationsFor.view.ts";
import { Inviting, InvitingLive } from "./Invitation/Inviting.policy.ts";
import { Lapsing, LapsingLive } from "./Invitation/Lapsing.policy.ts";
import {
  PendingInvitations,
  PendingInvitationsLive,
} from "./Invitation/PendingInvitations.query.ts";
import { Sending } from "./Invitation/Sending.decision.ts";
import { Bearer } from "./Key/Bearer.view.ts";
import { Digest } from "./Key/Digest.aggregate.ts";
import { DropDigest } from "./Key/DropDigest.rewrite.ts";
import { DropKey } from "./Key/DropKey.rewrite.ts";
import { Issuance } from "./Key/Issuance.decision.ts";
import { Key } from "./Key/Key.aggregate.ts";
import { Keys, KeysLive } from "./Key/Keys.view.ts";
import { ConnectDomain } from "./Partner/ConnectDomain.view.ts";
import { Offboarding, OffboardingLive } from "./Partner/Offboarding.policy.ts";
import { Onboarding } from "./Partner/Onboarding.decision.ts";
import { Partner } from "./Partner/Partner.aggregate.ts";
import { PartnerBearer } from "./Partner/PartnerBearer.view.ts";
import { PartnerKey } from "./Partner/PartnerKey.aggregate.ts";
import { PartnerKeyIssuance } from "./Partner/PartnerKeyIssuance.decision.ts";
import { PartnerKeys, PartnerKeysLive } from "./Partner/PartnerKeys.view.ts";
import { Partnership, PartnershipLive } from "./Partner/Partnership.view.ts";
import { SelfService, SelfServiceLive } from "./Partner/SelfService.query.ts";
import { Tenancy, TenancyLive } from "./Partner/Tenancy.query.ts";
import { Belongings, BelongingsLive } from "./Workspace/Belongings.query.ts";
import { BySlug, BySlugLive } from "./Workspace/BySlug.query.ts";
import { CustomerOf, CustomerOfLive } from "./Workspace/CustomerOf.query.ts";
import { DropSlug } from "./Workspace/DropSlug.rewrite.ts";
import { DropWorkspace } from "./Workspace/DropWorkspace.rewrite.ts";
import { EraseWorkspace, EraseWorkspaceLive } from "./Workspace/EraseWorkspace.saga.ts";
import { Erasing, ErasingLive } from "./Workspace/Erasing.policy.ts";
import { Founding } from "./Workspace/Founding.decision.ts";
import { IdClaim } from "./Workspace/IdClaim.aggregate.ts";
import { Members, MembersLive } from "./Workspace/Members.view.ts";
import { Memberships } from "./Workspace/Memberships.view.ts";
import { Oversight, OversightLive } from "./Workspace/Oversight.query.ts";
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
    aggregates: [
      Workspace,
      SlugClaim,
      IdClaim,
      InvitationClaim,
      Key,
      Digest,
      Account,
      Partner,
      PartnerKey,
    ],
    decisions: [Founding, Reslugging, Sending, Issuance, Onboarding, PartnerKeyIssuance],
    views: [
      Members,
      Standing,
      Keys,
      Bearer,
      Invitations,
      InvitationsFor,
      Memberships,
      Closure,
      Partnership,
      PartnerKeys,
      PartnerBearer,
      ConnectDomain,
    ],
    policies: [Inviting, Lapsing, Erasing, Closing, Offboarding],
    queries: [
      Workspaces,
      WorkspacesOf,
      CustomerOf,
      BySlug,
      Oversight,
      Belongings,
      SelfService,
      Tenancy,
      PendingInvitations,
    ],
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
  LapsingLive,
  PendingInvitationsLive,
  WorkspacesLive,
  CustomerOfLive,
  WorkspacesOfLive,
  BySlugLive,
  ErasingLive,
  ClosingLive,
  ClosureLive,
  OversightLive,
  BelongingsLive,
  EraseWorkspaceLive,
  ForgetAccountLive,
  PartnershipLive,
  PartnerKeysLive,
  SelfServiceLive,
  TenancyLive,
  OffboardingLive,
);
