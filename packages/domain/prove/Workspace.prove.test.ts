import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  hasOpenInvitation,
  invitationsTo,
  removeInvitations,
  Workspace,
} from "../src/access/Workspace.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Workspace formal SMT proofs (Prove)", () => {
  it.effect(
    "proves Workspace keeps at least one owner and erased workspaces stay erased",
    () =>
      Effect.gen(function* () {
        // The helpers that read an invitation the prover cannot see are taken as able to answer
        // anything, so what is proven holds whatever they answer.
        const report = yield* Prove.report(Workspace, {
          opaque: [hasOpenInvitation, invitationsTo, removeInvitations],
          source: at("src/access/Workspace.aggregate.ts"),
        });

        // Honest Prove gaps for `ActiveWorkspaceAlwaysHasOwner` (covered in `Access.story.test.ts`):
        // - `CreateWorkspace` -> `Unknown` (solver cannot evaluate `ownerCount` loop over `Record`).
        // - `ProvisionMember`, `ChangeMemberRole`, `RemoveMember` -> `Unconfirmed` (cannot construct
        //   `state.invitations`); `ProvisionMember` is covered in `WorkspaceProvisioning.story.test.ts`.
        // - `AcceptInvitation` -> `NotTranslated` (`actor.email.trim()`).
        expect(
          holdsFor(
            report,
            ["ActiveWorkspaceAlwaysHasOwner"],
            ["RenameWorkspace", "InviteMember", "RevokeInvitation", "EraseWorkspace"],
          ),
        ).toEqual([]);

        // Honest Prove gap for `ErasedWorkspaceStaysErased` (covered in `Access.story.test.ts`):
        // - `AcceptInvitation` -> `NotTranslated` (`actor.email.trim()`).
        expect(
          holdsFor(
            report,
            ["ErasedWorkspaceStaysErased"],
            [
              "CreateWorkspace",
              "RenameWorkspace",
              "InviteMember",
              "RevokeInvitation",
              "ProvisionMember",
              "ChangeMemberRole",
              "RemoveMember",
              "EraseWorkspace",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
