import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { policyRetryOptions, retryPolicyDelivery } from "../shared/PolicyRetry.ts";
import { ErasureNotifier } from "./ErasureNotifier.external.ts";
import { Workspace } from "./Workspace.aggregate.ts";
import { WorkspaceErased } from "./Workspace.command.ts";

/** Triggers external cleanup (including PostHog person deletion) whenever a workspace is erased. */
export class ErasureCleanup extends Domain.Policy("ErasureCleanup", {
  from: Workspace,
  on: [WorkspaceErased],
}) {}

export const ErasureCleanupLive = ErasureCleanup.toLayer(
  Effect.gen(function* () {
    const notifier = yield* ErasureNotifier;

    return Effect.fn(function* ({ event }) {
      yield* retryPolicyDelivery(
        "ErasureCleanup.purgeWorkspace",
        { erasedBy: event.erasedBy, workspaceId: event.workspaceId },
        notifier.purgeWorkspace({
          erasedBy: event.erasedBy,
          workspaceId: event.workspaceId,
        }),
      );
    });
  }),
  policyRetryOptions,
);
