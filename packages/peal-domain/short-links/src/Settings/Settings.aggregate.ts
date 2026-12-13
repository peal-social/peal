import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ChooseDefault, DefaultChosen } from "./ChooseDefault.command.ts";

/** A workspace's short-link settings: its default for new posts. */
export class Settings extends Domain.Aggregate(
  "Settings",
  {
    id: WorkspaceId,
    state: Schema.Struct({ byDefault: Schema.Boolean }),
    initial: { byDefault: false },
    commands: [ChooseDefault],
    keyOf: (command) => command.workspaceId,
    decide: {
      ChooseDefault: Effect.fn(function* (s, cmd) {
        yield* memberWith("organization:update", cmd.workspaceId);

        return s.byDefault === cmd.byDefault
          ? []
          : [DefaultChosen.make({ byDefault: cmd.byDefault })];
      }),
    },
    evolve: {
      DefaultChosen: (_, e) => ({ byDefault: e.byDefault }),
    },
    reply: {
      ChooseDefault: (s) => ({ byDefault: s.byDefault }),
    },
  },
  { description: "A workspace's short-link settings." },
) {}
