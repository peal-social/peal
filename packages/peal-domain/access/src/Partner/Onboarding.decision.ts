import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SlugClaimed, SlugTaken, WorkspaceExists } from "../Workspace/CreateWorkspace.command.ts";
import { SlugClaim } from "../Workspace/SlugClaim.aggregate.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AddCustomer, CustomerAdded, CustomerWorkspaceCreated, ExternalIdTaken } from "./AddCustomer.command.ts";
import { Partner } from "./Partner.aggregate.ts";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";

/**
 * Make a customer's workspace, add it to its partner and claim its slug
 * together: all three are recorded, or none. A partner's external id names
 * one of its workspaces at most; the one that has it is answered.
 */
export class Onboarding extends Domain.Decision(AddCustomer, {
  reads: { partner: Partner, workspace: Workspace, claim: SlugClaim },
  keyOf: (cmd) => ({ partner: cmd.partnerId, workspace: cmd.workspaceId, claim: cmd.slug }),
  decide: Effect.fn(function* ({ partner, workspace, claim }, cmd) {
    const p = partner.state;
    if (p._tag !== "Open") return yield* new PartnerNotFound();
    if (cmd.externalId !== null) {
      const held = Object.entries(p.customers).find(([, externalId]) => externalId === cmd.externalId);
      if (held !== undefined) return yield* new ExternalIdTaken({ workspaceId: WorkspaceId.make(held[0]) });
    }
    if (workspace.state._tag !== "Absent") return yield* new WorkspaceExists();
    if (claim.state._tag !== "Free") return yield* new SlugTaken();
    return [
      partner.record(new CustomerAdded({ workspaceId: cmd.workspaceId, externalId: cmd.externalId, name: cmd.name })),
      workspace.record(new CustomerWorkspaceCreated({ partnerId: cmd.partnerId, name: cmd.name, slug: cmd.slug })),
      claim.record(new SlugClaimed({ workspaceId: cmd.workspaceId })),
    ];
  }),
}) {}
