import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Non-PII facts announced by the automations model to webhooks and notifications. */
export type AutomationFact =
  | {
      readonly _tag: "WorkflowRunStarted";
      readonly eventId: string;
      readonly workspaceId: WorkspaceId;
      readonly workflowId: string;
      readonly executionId: string;
      readonly triggerType: string;
      readonly occurredAt: DateTime.Utc;
    }
  | {
      readonly _tag: "WorkflowRunCompleted";
      readonly eventId: string;
      readonly workspaceId: WorkspaceId;
      readonly workflowId: string;
      readonly executionId: string;
      readonly triggerType: string;
      readonly stepsExecuted: number;
      readonly occurredAt: DateTime.Utc;
    }
  | {
      readonly _tag: "WorkflowRunFailed";
      readonly eventId: string;
      readonly workspaceId: WorkspaceId;
      readonly workflowId: string;
      readonly executionId: string;
      readonly triggerType: string;
      readonly errorCode: string;
      readonly occurredAt: DateTime.Utc;
    };

/** Port for announcing automation/workflow lifecycle facts to webhooks and notifications. */
export class Announcements extends Context.Service<
  Announcements,
  {
    readonly announce: (fact: AutomationFact) => Effect.Effect<void>;
  }
>()("Peal/Automations/Announcements") {}

/** No-op announcements port for stories and unit tests. */
export const NoopAnnouncements = Layer.succeed(
  Announcements,
  Announcements.of({
    announce: () => Effect.void,
  }),
);
