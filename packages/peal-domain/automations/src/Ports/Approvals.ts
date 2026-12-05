import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Notification hook when an approval request is opened, decided, or expired. */
export interface ApprovalNotice {
  readonly workspaceId: WorkspaceId;
  readonly automationId: string;
  readonly approvalId: string;
  readonly actionType: string;
  readonly status: "pending" | "approved" | "rejected" | "expired";
  readonly expiresAt: DateTime.Utc;
}

/** Port notifying workspace members about human-in-the-loop approval requests. */
export class ApprovalsPort extends Context.Service<
  ApprovalsPort,
  {
    readonly notify: (notice: ApprovalNotice) => Effect.Effect<void>;
  }
>()("Peal/Automations/ApprovalsPort") {}

/** No-op approvals notification port for tests and stories. */
export const NoopApprovalsPort = Layer.succeed(
  ApprovalsPort,
  ApprovalsPort.of({
    notify: () => Effect.void,
  }),
);
