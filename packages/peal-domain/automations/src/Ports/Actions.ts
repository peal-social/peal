import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { FactRecord } from "../Evaluator.ts";
import type { NotifyChannel } from "../RuleSpec.ts";

/** Failure returned by an external action execution. */
export class ActionFailed extends Schema.TaggedError<
  ActionFailed,
  { readonly brand: unique symbol }
>()("ActionFailed", {
  code: Schema.String,
  retryable: Schema.Boolean,
}) {}

/** Outbound notification request executed by `notify.send`. */
export interface NotifyRequest {
  readonly workspaceId: WorkspaceId;
  readonly automationId: string;
  readonly runId: string;
  readonly channel: NotifyChannel;
  readonly target: string;
  readonly title?: string;
  readonly message: string;
}

/** Outbound SSRF-guarded webhook request executed by `webhook.call`. */
export interface WebhookRequest {
  readonly workspaceId: WorkspaceId;
  readonly automationId: string;
  readonly runId: string;
  readonly url: string;
  readonly method: "POST" | "PUT";
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: FactRecord;
}

/** Outbound automated message request (always automated; HUMAN_AGENT always rejected). */
export interface AutomatedMessageRequest {
  readonly workspaceId: WorkspaceId;
  readonly automationId: string;
  readonly runId: string;
  readonly socialAccountId: string;
  readonly conversationId: string;
  readonly text: string;
  readonly automated: true;
  readonly humanAgent?: false;
  readonly attachments?: ReadonlyArray<{ readonly type: string; readonly url: string }>;
  readonly buttons?: ReadonlyArray<
    | { readonly type: "url"; readonly title: string; readonly url: string }
    | { readonly type: "postback"; readonly title: string; readonly payload: string }
  >;
  readonly quickReplies?: ReadonlyArray<{ readonly title: string; readonly payload: string }>;
  readonly cards?: ReadonlyArray<{
    readonly title: string;
    readonly subtitle?: string | null;
    readonly imageUrl?: string | null;
    readonly defaultUrl?: string | null;
    readonly buttons?: ReadonlyArray<
      | { readonly type: "url"; readonly title: string; readonly url: string }
      | { readonly type: "postback"; readonly title: string; readonly payload: string }
    >;
  }>;
  readonly template?: {
    readonly name: string;
    readonly language: string;
    readonly parameters?: ReadonlyArray<string>;
  };
}

/** Outbound automated comment reply request. */
export interface CommentReplyRequest {
  readonly workspaceId: WorkspaceId;
  readonly automationId: string;
  readonly runId: string;
  readonly commentId: string;
  readonly threadId: string;
  readonly text: string;
  readonly automated: true;
}

/** Conversation handoff to a human agent. */
export interface HandoffRequest {
  readonly workspaceId: WorkspaceId;
  readonly conversationId: string;
  readonly assigneeId?: string;
  readonly note?: string;
}

/** AI generation step request (BYO provider key). */
export interface AiStepRequest {
  readonly workspaceId: WorkspaceId;
  readonly provider: string;
  readonly model: string;
  readonly prompt: string;
  readonly systemPrompt?: string;
}

/**
 * Outbound action port implemented in `peal-server` over internal clients
 * and `PublicHttp`. Keeps `peal-domain-automations` isolated from sibling models.
 */
export class Actions extends Context.Service<
  Actions,
  {
    readonly sendNotification: (
      request: NotifyRequest,
    ) => Effect.Effect<{ readonly delivered: boolean }, ActionFailed>;
    readonly callWebhook: (
      request: WebhookRequest,
    ) => Effect.Effect<{ readonly status: number }, ActionFailed>;
    readonly sendMessage: (
      request: AutomatedMessageRequest,
    ) => Effect.Effect<{ readonly messageId: string }, ActionFailed>;
    readonly replyToComment: (
      request: CommentReplyRequest,
    ) => Effect.Effect<{ readonly replyId: string }, ActionFailed>;
    readonly handoffConversation: (
      request: HandoffRequest,
    ) => Effect.Effect<{ readonly handedOff: boolean }, ActionFailed>;
    readonly runAiStep: (
      request: AiStepRequest,
    ) => Effect.Effect<{ readonly output: string }, ActionFailed>;
  }
>()("Peal/Automations/Actions") {}

/** In-memory no-op/recording Actions implementation for stories and tests. */
export const NoopActions = Layer.succeed(
  Actions,
  Actions.of({
    sendNotification: () => Effect.succeed({ delivered: true }),
    callWebhook: () => Effect.succeed({ status: 200 }),
    sendMessage: ({ runId }) => Effect.succeed({ messageId: `msg:${runId}` }),
    replyToComment: ({ runId }) => Effect.succeed({ replyId: `reply:${runId}` }),
    handoffConversation: () => Effect.succeed({ handedOff: true }),
    runAiStep: ({ prompt }) => Effect.succeed({ output: `ai:${prompt.slice(0, 64)}` }),
  }),
);
