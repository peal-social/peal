import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Automation } from "../Automation/Automation.aggregate.ts";
import { AutomationIndex } from "../Automation/AutomationIndex.ts";
import { EraseAutomation } from "../Automation/EraseAutomation.command.ts";
import { Controls } from "../Controls/Controls.aggregate.ts";
import { EraseControls } from "../Controls/UpdateControls.command.ts";
import { Contacts } from "../Ports/Contacts.ts";
import { RunStore } from "../Run/RunStore.ts";
import { WorkspaceErased } from "./EraseWorkspace.command.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** Policy wiping all automations stores and retiring aggregates when a workspace is erased. */
export class Erasing extends Domain.Policy(
  "Erasing",
  {
    from: Workspace,
    on: [WorkspaceErased],
  },
  {
    description:
      "Purges all workspace rows from automations indexes and stores and clears aggregates on WorkspaceErased.",
  },
) {}

export const ErasingLive = Erasing.toLayer(
  Effect.gen(function* () {
    const automations = yield* AutomationIndex;
    const runs = yield* RunStore;
    const contacts = yield* Contacts;
    const automationAgg = yield* Automation;
    const controlsAgg = yield* Controls;
    return Effect.fn(function* ({ source }) {
      const workspaceId = source.id;
      const existing = yield* automations.ofWorkspace(workspaceId);
      for (const row of existing) {
        yield* automationAgg
          .send(EraseAutomation.make({ automationId: row.automationId, workspaceId }), {
            commandId: `erase:${workspaceId}:${row.automationId}`,
          })
          .pipe(Effect.ignore);
      }
      yield* controlsAgg
        .send(EraseControls.make({ workspaceId }), {
          commandId: `erase:${workspaceId}:controls`,
        })
        .pipe(Effect.ignore);
      yield* automations.removeWorkspace(workspaceId);
      yield* runs.removeWorkspace(workspaceId);
      yield* contacts.removeWorkspace(workspaceId);
    });
  }),
);
