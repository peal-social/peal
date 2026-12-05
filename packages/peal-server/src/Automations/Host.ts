import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  type AutomationIndex,
  MemoryAutomationIndex,
} from "peal-domain-automations/Automation/AutomationIndex";
import { Automations, AutomationsHandlers } from "peal-domain-automations/Automations.model";
import { dispatchAutomationEvent } from "peal-domain-automations/Engine";
import { InternalApi as AutomationsInternalApi } from "peal-domain-automations/InternalApi.api";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { type Actions } from "peal-domain-automations/Ports/Actions";
import { type AdsActions } from "peal-domain-automations/Ports/AdsActions";
import { type Contacts, MemoryContacts } from "peal-domain-automations/Ports/Contacts";
import { type Metering } from "peal-domain-automations/Ports/Metering";
import { type Triggers } from "peal-domain-automations/Ports/Triggers";
import { MemoryRunStore, type RunStore } from "peal-domain-automations/Run/RunStore";
import {
  MemorySequenceStore,
  type SequenceStore,
} from "peal-domain-automations/Sequence/SequenceStore";
import type { Audited } from "peal-domain-shared/Audit.middleware";
import type { Session } from "peal-domain-shared/Session.middleware";
import { AutomationsEventBridge } from "./EventBridge.ts";

export { grants } from "peal-domain-automations/Grants";

/** The stores kept outside the automations model. */
export type AutomationsStores = AutomationIndex | SequenceStore | RunStore | Contacts;

/** Every automations store in memory, fresh each time it is built. */
export const MemoryAutomationsStores = Layer.mergeAll(
  MemoryAutomationIndex,
  MemorySequenceStore,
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
  readonly ports: Layer.Layer<Actions | Triggers | AdsActions | Metering, EP, RP>;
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
        | RunStore
        | Contacts
        | Actions
        | AdsActions
        | Metering
        | typeof AutomationsInternalApi.Client.Identifier
      >();
      return AutomationsEventBridge.of({
        dispatch: (event) =>
          dispatchAutomationEvent(event).pipe(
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
