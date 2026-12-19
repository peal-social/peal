import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  createOwnerMembers,
  hasInvitation,
  hasMember,
  memberHasRole,
  ownerCount,
  putInvitation,
  putMemberRole,
  removeInvitation,
  removeMemberEntry,
  Workspace,
} from "../src/access/Workspace.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Workspace formal SMT proofs (Prove)", () => {
  it.effect(
    "proves Workspace keeps at least one owner and erased workspaces stay erased",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(Workspace, {
          opaque: [
            createOwnerMembers,
            hasInvitation,
            hasMember,
            memberHasRole,
            ownerCount,
            putInvitation,
            putMemberRole,
            removeInvitation,
            removeMemberEntry,
          ],
          source: at("src/access/Workspace.aggregate.ts"),
        });

        // `ActiveWorkspaceAlwaysHasOwner` is proved directly across all commands that leave `members`
        // intact or transition to `Erased`. Commands that mutate `Schema.Record(Schema.String, WorkspaceRole)`
        // (`CreateWorkspace`, `AcceptInvitation`, `ChangeMemberRole`, `RemoveMember`) have opaque
        // dictionary updates in Prove and have last-owner enforcement covered in Access.story.test.ts.
        expect(
          holdsFor(
            report,
            ["ActiveWorkspaceAlwaysHasOwner"],
            ["RenameWorkspace", "InviteMember", "RevokeInvitation", "EraseWorkspace"],
          ),
        ).toEqual([]);

        // `ErasedWorkspaceStaysErased` is proved across all non-email-normalizing commands (note:
        // `AcceptInvitation` normalizes `email.trim().toLowerCase()` and resolves invitation roles
        // from `Schema.Record`, which Prove marks NotTranslated; covered in Access.story.test.ts).
        expect(
          holdsFor(
            report,
            ["ErasedWorkspaceStaysErased"],
            [
              "CreateWorkspace",
              "RenameWorkspace",
              "InviteMember",
              "RevokeInvitation",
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
