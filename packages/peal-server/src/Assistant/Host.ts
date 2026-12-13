import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Assistant, AssistantHandlers } from "peal-domain-assistant/Assistant.model";
import { grants as assistantGrants } from "peal-domain-assistant/Grants";
import { InternalApi as AssistantInternalApi } from "peal-domain-assistant/InternalApi.api";
import { MemberApi as AssistantApi } from "peal-domain-assistant/MemberApi.api";
import { AllowanceLive, StandingLive } from "./BillingPorts.ts";
import { ChoicesReaderSlot, fillChoices } from "./ChoicesReader.ts";
import { generatedFilesOver } from "./GeneratedFiles.ts";
import { GeneratorsLive } from "./GeneratorsLive.ts";
import { makingOver } from "./Making.ts";
import { MemoryNotices } from "./MemoryNotices.ts";
import { KeysLive, ProviderKeysLive } from "./ProviderKeys.ts";
import { AssistantHost, type AssistantHostServices, OwnersLive } from "./Rounds.ts";
import { TermsLive } from "./TermsLive.ts";

/** The Apis the assistant's routes serve: its members' (the session judges it) and the in-process one. */
export const assistantApis = { member: AssistantApi, internal: AssistantInternalApi } as const;

/** What the assistant grants each role: `assistant:use` and `assistant:configure` (the agent's grants name the same). */
export { assistantGrants };

/**
 * The assistant model, hosted: its member-facing commands behind the
 * server's `Session` and `Audited` (`member`), its `Terms` middleware over
 * billing and the model's own `Choices`, its `Standing` middleware, and its
 * ports: billing's meters (`Allowance`), the provider keys (`Keys`, over
 * {@link ProviderKeysLive}: the `KeyRows` store and the social accounts'
 * keyring, both from `shared`), the generators ({@link GeneratorsLive}:
 * the providers of `shared`'s `Makers`, what they made kept in `media` as
 * the member who asked) and the notices
 * (in memory until the notifications model is hosted; then `NoticesLive`).
 *
 * `shared` is the platform, the stores and the outside services (it must
 * hold `KeyRows`, `TokenCipher`, `Makers`, `ServerModels` and
 * `StoredFiles`); `billing` gives billing's internal client; `media` is the
 * media model's host with the access model's internal client (who a member
 * is now). It returns the host, the server's clients of it, the host's
 * context for the agent's rounds (`AssistantHost`), the provider keys the
 * provider routes seal with, the owners of the sessions' rounds, and
 * `making`: the images, voice-overs and transcripts its routes make.
 */
export const hostAssistant = <
  MS,
  EM,
  RM,
  SS,
  ES,
  RS,
  BS,
  EB,
  RB,
  MM,
  EMM,
  RMM,
  EN = never,
  RN = never,
>(
  member: Layer.Layer<MS, EM, RM>,
  shared: Layer.Layer<SS, ES, RS>,
  billing: Layer.Layer<BS, EB, RB>,
  media: Layer.Layer<MM, EMM, RMM>,
  options: {
    readonly notices?: Layer.Layer<Layer.Success<typeof MemoryNotices>, EN, RN>;
  } = {},
) => {
  const keys = ProviderKeysLive.pipe(Layer.provide(shared));
  const files = generatedFilesOver(media).pipe(Layer.provide(shared));
  const generators = GeneratorsLive.pipe(
    Layer.provide(Layer.mergeAll(files, keys)),
    Layer.provide(media),
    Layer.provide(shared),
  );
  const core = Layer.mergeAll(member, TermsLive, StandingLive).pipe(
    Layer.provideMerge(Assistant.layer(AssistantHandlers)),
    Layer.provide(AllowanceLive),
    Layer.provide(KeysLive.pipe(Layer.provide(keys))),
    Layer.provide(generators),
    Layer.provide(options.notices ?? MemoryNotices),
    Layer.provide(ChoicesReaderSlot),
    Layer.provide(billing),
    Layer.provide(shared),
  );
  // `Terms` reads the model it serves: handed its internal client once the model is up.
  const assistant = Layer.mergeAll(
    core,
    fillChoices.pipe(
      Layer.provide(AssistantInternalApi.layerClientInProcess.pipe(Layer.provide(core))),
      Layer.provide(ChoicesReaderSlot),
    ),
  );
  const clients = Layer.mergeAll(
    AssistantInternalApi.layerClientInProcess,
    AssistantApi.layerClientInProcess,
  ).pipe(Layer.provide(assistant));
  const host = Layer.effect(AssistantHost, Effect.context<AssistantHostServices>()).pipe(
    Layer.provide(assistant),
  );
  const making = makingOver(assistant).pipe(
    Layer.provide(Layer.mergeAll(keys, files)),
    Layer.provide(shared),
  );
  return { assistant, clients, host, keys, owners: OwnersLive, making };
};
