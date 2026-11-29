import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ChooseShortLinkDefault, ShortLinkDefaultChosen } from "./ChooseShortLinkDefault.command.ts";

/** A workspace's short-link settings: its default for new posts. */
export class WorkspaceShortLinks extends Domain.Aggregate(
  "WorkspaceShortLinks",
  {
    id: WorkspaceId,
    state: Schema.Struct({ byDefault: Schema.Boolean }),
    initial: { byDefault: false },
    commands: [ChooseShortLinkDefault],
    keyOf: (command) => command.workspaceId,
    decide: {
      ChooseShortLinkDefault: Effect.fn(function* (s, cmd) {
        yield* memberWith("organization:update", cmd.workspaceId);
        return s.byDefault === cmd.byDefault
          ? []
          : [new ShortLinkDefaultChosen({ byDefault: cmd.byDefault })];
      }),
    },
    evolve: {
      ShortLinkDefaultChosen: (_, e) => ({ byDefault: e.byDefault }),
    },
    reply: {
      ChooseShortLinkDefault: (s) => ({ byDefault: s.byDefault }),
    },
  },
  { description: "A workspace's short-link settings." },
) {}
