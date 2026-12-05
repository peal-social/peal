import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type AdRuleStore, MemoryAdRuleStore } from "peal-domain-automations/AdRule/AdRuleStore";
import {
  type ApprovalStore,
  MemoryApprovalStore,
} from "peal-domain-automations/Approval/ApprovalStore";
import {
  type AutomationIndex,
  MemoryAutomationIndex,
} from "peal-domain-automations/Automation/AutomationIndex";
import { Automations, AutomationsHandlers } from "peal-domain-automations/Automations.model";
import { dispatchAutomationEvent } from "peal-domain-automations/Engine";
import { resolvePath } from "peal-domain-automations/Evaluator";
import { InternalApi as AutomationsInternalApi } from "peal-domain-automations/InternalApi.api";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { type Actions } from "peal-domain-automations/Ports/Actions";
import { type AdsActions } from "peal-domain-automations/Ports/AdsActions";
import { type Announcements } from "peal-domain-automations/Ports/Announcements";
import { type ApprovalsPort } from "peal-domain-automations/Ports/Approvals";
import { type Contacts, MemoryContacts } from "peal-domain-automations/Ports/Contacts";
import { type Metering } from "peal-domain-automations/Ports/Metering";
import { type Triggers } from "peal-domain-automations/Ports/Triggers";
import { MemoryRunStore, type RunStore } from "peal-domain-automations/Run/RunStore";
import {
  MemorySequenceStore,
  type SequenceStore,
} from "peal-domain-automations/Sequence/SequenceStore";
import {
  MemoryTemplateStore,
  type TemplateStore,
} from "peal-domain-automations/Template/TemplateStore";
import {
  MemoryWorkflowStore,
  type WorkflowStore,
} from "peal-domain-automations/Workflow/WorkflowStore";
import { dispatchWorkflowTrigger } from "peal-domain-automations/WorkflowEngine";
import type { Audited } from "peal-domain-shared/Audit.middleware";
import type { Session } from "peal-domain-shared/Session.middleware";
import { AutomationsEventBridge } from "./EventBridge.ts";

export { grants } from "peal-domain-automations/Grants";

/** The stores kept outside the automations model. */
export type AutomationsStores =
  | AutomationIndex
  | SequenceStore
  | WorkflowStore
  | AdRuleStore
  | ApprovalStore
  | TemplateStore
  | RunStore
  | Contacts;

/** Every automations store in memory, fresh each time it is built. */
export const MemoryAutomationsStores = Layer.mergeAll(
  MemoryAutomationIndex,
  MemorySequenceStore,
  MemoryWorkflowStore,
  MemoryAdRuleStore,
  MemoryApprovalStore,
  MemoryTemplateStore,
  MemoryRunStore,
  MemoryContacts,
);

const automationsModel = Automations.layer(AutomationsHandlers);

/**
 * Hosts the automations domain model with its stores, member/internal clients,
 * execution ports, and event-dispatch bridge.
 */
export const hostAutomations = <S, ES, RS, EM, RM, EP, RP>(options: {
  readonly shared: Layer.Layer<S, ES, RS>;
  readonly member: Layer.Layer<Session | Audited, EM, RM>;
  readonly ports: Layer.Layer<
    Actions | Triggers | AdsActions | Metering | Announcements | ApprovalsPort,
    EP,
    RP
  >;
}) => {
  const automations = options.member.pipe(
    Layer.provideMerge(automationsModel),
    Layer.provide(options.shared),
  );
  const internal = AutomationsInternalApi.layerClientInProcess.pipe(Layer.provide(automations));
  const clients = Layer.mergeAll(
    internal,
    AutomationsApi.layerClientInProcess.pipe(Layer.provide(automations)),
    options.ports,
  );
  const execution = Layer.mergeAll(internal, options.ports, options.shared);
  const bridge = Layer.effect(
    AutomationsEventBridge,
    Effect.gen(function* () {
      const ctx = yield* Effect.context<
        | AutomationIndex
        | SequenceStore
        | WorkflowStore
        | ApprovalStore
        | RunStore
        | Contacts
        | Actions
        | Triggers
        | AdsActions
        | Metering
        | Announcements
        | ApprovalsPort
        | typeof AutomationsInternalApi.Client.Identifier
      >();
      return AutomationsEventBridge.of({
        dispatch: (event) =>
          Effect.gen(function* () {
            yield* dispatchAutomationEvent(event);
            if (event.type === "message.received" || event.type === "comment.received") {
              const contactRaw =
                resolvePath(event.facts, "contact.id") ??
                resolvePath(event.facts, "message.conversationId") ??
                resolvePath(event.facts, "comment.id");
              const socialAccountRaw =
                resolvePath(event.facts, "message.socialAccountId") ??
                resolvePath(event.facts, "comment.socialAccountId");
              const conversationRaw = resolvePath(event.facts, "message.conversationId");
              const textRaw =
                resolvePath(event.facts, "message.text") ??
                resolvePath(event.facts, "comment.text");
              yield* dispatchWorkflowTrigger({
                eventId: event.eventId,
                workspaceId: event.workspaceId,
                triggerType: event.type === "message.received" ? "inbound_message" : "comment",
                occurredAt: event.occurredAt,
                contactId: typeof contactRaw === "string" ? contactRaw : null,
                socialAccountId: typeof socialAccountRaw === "string" ? socialAccountRaw : null,
                conversationId: typeof conversationRaw === "string" ? conversationRaw : null,
                text: typeof textRaw === "string" ? textRaw : null,
                ...(event.type === "comment.received" &&
                typeof event.facts["comment"] === "object" &&
                event.facts["comment"] !== null
                  ? { comment: event.facts["comment"] as Record<string, unknown> }
                  : {}),
                ...(event.automated === undefined ? {} : { automated: event.automated }),
              });
            }
          }).pipe(
            Effect.asVoid,
            Effect.catchCause((cause) =>
              Effect.logWarning("Automations event dispatch failed", cause),
            ),
            Effect.provide(ctx),
          ),
      });
    }),
  ).pipe(Layer.provide(execution));
  return { automations, internal, clients, execution, bridge };
};
