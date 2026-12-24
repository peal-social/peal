import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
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
      // Single attempt: the server adapter stores a durable erasure job before it deletes anything,
      // so after a failure that job carries on. When it can't store the job it dies instead, and
      // the runtime delivers this event again.
      yield* notifier
        .purgeWorkspace({
          erasedBy: event.erasedBy,
          workspaceId: event.workspaceId,
        })
        .pipe(
          Effect.flatMap((result) =>
            result.purged
              ? Effect.void
              : Effect.logWarning(
                  "ErasureCleanup.purgeWorkspace reported purged=false; external erasure was not completed",
                ).pipe(
                  Effect.annotateLogs({
                    erasedBy: event.erasedBy,
                    workspaceId: event.workspaceId,
                  }),
                ),
          ),
          Effect.catchTag("ErasureDeliveryFailed", (error) =>
            Effect.logWarning("ErasureCleanup.purgeWorkspace failed; durable retry expected").pipe(
              Effect.annotateLogs({
                erasedBy: event.erasedBy,
                errorTag: error._tag,
                reason: error.reason,
                workspaceId: event.workspaceId,
              }),
            ),
          ),
        );
    });
  }),
);
