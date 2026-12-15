import * as Domain from "@alchemy.run/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Schema from "effect/Schema";

export class ErasureDeliveryFailed extends Schema.TaggedError<
  ErasureDeliveryFailed,
  { readonly brand: unique symbol }
>()("ErasureDeliveryFailed", { reason: Schema.String }) {}

/** External system notified on GDPR/workspace erasure (e.g. PostHog person deletion & vault purge). */
export class ErasureNotifier extends Domain.ExternalSystem("ErasureNotifier", {
  purgeWorkspace: {
    args: {
      erasedBy: UserId,
      workspaceId: WorkspaceId,
    },
    error: ErasureDeliveryFailed,
    success: { purged: Schema.Boolean },
  },
}) {}
