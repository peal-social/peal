import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberInPerson } from "peal-domain-shared/Permission";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { reads } from "../Mode.ts";
import { Network } from "../Network.ts";
import { manageAds } from "../Permissions.ts";
import { Settings } from "../Placement/Settings.ts";
import { AdsUnavailable } from "./ConnectAdAccount.command.ts";

/**
 * Who may sign in to an ad network for the caller's workspace: the caller,
 * a member with `ads:manage` in their own session, on a network the
 * operator turned on. The server asks it, with the member's own request,
 * before each step of a sign-in (leaving for the network, coming back,
 * picking accounts), then records the sign-in and connects the accounts
 * picked through the internal Api, whose commands carry no session.
 */
export class Signer extends Domain.Query(
  "Signer",
  {
    input: { network: Network },
    success: Schema.Struct({ workspaceId: WorkspaceId, userId: UserId }),
    middleware: [Session],
    rejects: [MissingPermission, PersonRequired, AdsUnavailable],
  },
  {
    description:
      "Whether the caller may sign in to the ad network for their workspace (ads:manage, in their own session, on a network this server offers), answering who they are and the workspace.",
  },
) {}

export const SignerLive = Signer.toLayer(
  Effect.gen(function* () {
    const settings = yield* Settings;

    return Effect.fn(function* ({ network }) {
      const actor = yield* memberInPerson(manageAds);
      const modes = yield* settings.modes;
      if (!reads(modes, network)) return yield* AdsUnavailable.make({ network });

      return { workspaceId: actor.workspaceId, userId: actor.userId };
    });
  }),
);
