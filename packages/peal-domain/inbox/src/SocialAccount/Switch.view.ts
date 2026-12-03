import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SocialAccount } from "./SocialAccount.aggregate.ts";

export const SwitchState = Schema.Union([
  Schema.TaggedStruct("Off", {}),
  Schema.TaggedStruct("On", { workspaceId: WorkspaceId }),
]);
export type SwitchState = typeof SwitchState.Type;

const off: SwitchState = { _tag: "Off" };

/**
 * Whether a social account's messages are on, and in which workspace: what
 * the server's middlewares and the gate read before a message or a private
 * reply, so none goes out once they are off. Internal: no middleware,
 * served in process only.
 */
export class Switch extends Domain.View(
  "Switch",
  {
    from: [SocialAccount],
    key: SocialAccount,
    state: SwitchState,
    initial: off,
    evolve: {
      MessagesTurnedOn: (_, e) => ({ _tag: "On" as const, workspaceId: e.workspaceId }),
      MessagesTurnedOff: () => off,
      SocialAccountGone: () => off,
    },
  },
  {
    description:
      "Whether a social account's messages are on, and in which workspace, in process only.",
  },
) {}
