import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Outcome, PersonStep, WorkspaceStep } from "./Step.ts";

/**
 * The other models, and sign-in, as an erasure reaches them. The server
 * implements each call with the models' internal Apis, under ids made from
 * the workspace or the person and the step, so a call made again acts
 * once. Ids in, nothing personal out: what a call reads of the person
 * (their name and address, for the legal hold) it reads and seals itself.
 *
 * - `erase`: the model forgets the workspace: what sends stops, what it
 *   keeps goes (events rewritten, stores emptied, vault keys shredded,
 *   files deleted, tokens revoked, the subscription ended). `wait` while
 *   it may not yet (a boost that may still spend, an article whose call
 *   is under way): asked again.
 * - `forget`: the model forgets a person in the workspaces they leave,
 *   which keep what they wrote without them.
 * - `hold`: the legal model keeps what the law has a host keep to identify
 *   the person, sealed under its own keys, when the operator keeps it.
 * - `close`: sign-in forgets the account: its sessions, its ways to sign
 *   in, its name and address.
 */
export class Erasure extends Domain.ExternalSystem(
  "Erasure",
  {
    erase: { args: { step: WorkspaceStep, workspaceId: WorkspaceId }, success: Outcome },
    forget: {
      args: { step: PersonStep, userId: UserId, workspaceIds: Schema.Array(WorkspaceId) },
      success: Outcome,
    },
    hold: { args: { userId: UserId } },
    close: { args: { userId: UserId } },
  },
  {
    description: "Every model, and sign-in, as a workspace's or an account's erasure reaches them.",
  },
) {}
