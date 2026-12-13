import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  IdClaimed,
  SlugClaimed,
  SlugTaken,
  WorkspaceExists,
} from "../Workspace/CreateWorkspace.command.ts";
import { IdClaim } from "../Workspace/IdClaim.aggregate.ts";
import { SlugClaim } from "../Workspace/SlugClaim.aggregate.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import {
  AddCustomer,
  CustomerAdded,
  CustomerWorkspaceCreated,
  ExternalIdTaken,
} from "./AddCustomer.command.ts";
import { Partner } from "./Partner.aggregate.ts";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";

/**
 * Make a customer's workspace, add it to its partner and claim its slug
 * together, and claim its id for good (`IdClaim`): all are recorded, or none. A partner's external id names
 * one of its workspaces at most; the one that has it is answered.
 */
export class Onboarding extends Domain.Decision(AddCustomer, {
  reads: { partner: Partner, workspace: Workspace, claim: SlugClaim, id: IdClaim },
  keyOf: (cmd) => ({
    partner: cmd.partnerId,
    workspace: cmd.workspaceId,
    claim: cmd.slug,
    id: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ partner, workspace, claim, id }, cmd) {
    const p = partner.state;
    if (p._tag !== "Open") return yield* PartnerNotFound.make();
    if (cmd.externalId !== null) {
      const held = Object.entries(p.customers).find(
        ([, externalId]) => externalId === cmd.externalId,
      );
      if (held !== undefined)
        return yield* ExternalIdTaken.make({ workspaceId: WorkspaceId.make(held[0]) });
    }
    if (workspace.state._tag !== "Absent" || id.state._tag !== "Free")
      return yield* WorkspaceExists.make();
    if (claim.state._tag !== "Free") return yield* SlugTaken.make();

    return [
      partner.record(
        CustomerAdded.make({
          workspaceId: cmd.workspaceId,
          externalId: cmd.externalId,
          name: cmd.name,
        }),
      ),
      workspace.record(
        CustomerWorkspaceCreated.make({ partnerId: cmd.partnerId, name: cmd.name, slug: cmd.slug }),
      ),
      claim.record(SlugClaimed.make({ workspaceId: cmd.workspaceId })),
      id.record(IdClaimed.make()),
    ];
  }),
}) {}
