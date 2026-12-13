import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { system } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { DeleteWorkspace } from "../Workspace/DeleteWorkspace.command.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { CustomerOffboarded } from "./OffboardCustomer.command.ts";
import { Partner } from "./Partner.aggregate.ts";

/**
 * Whenever a partner lets a customer's workspace go, delete the workspace
 * as the system, as a closing account deletes the workspaces it alone
 * held: the same erasure as any deleted workspace, never beside it. The
 * command id names the workspace, so a redelivered event deletes it once.
 */
export class Offboarding extends Domain.Policy(
  "Offboarding",
  { from: Partner, on: [CustomerOffboarded] },
  {
    description: "Deletes the workspace a partner offboarded, through the workspace's own erasure.",
  },
) {}

export const OffboardingLive = Offboarding.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;

    return Effect.fn(function* ({ event }) {
      yield* workspaces
        .send(DeleteWorkspace.make({ workspaceId: event.workspaceId, name: "" }), {
          commandId: `offboard:${event.workspaceId}`,
        })
        .pipe(Effect.provideService(CurrentActor, system("Offboarding")), Effect.orDie);
    });
  }),
);
