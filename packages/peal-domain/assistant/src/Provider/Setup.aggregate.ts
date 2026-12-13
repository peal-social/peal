import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberThemself } from "../Actors.ts";
import { configureAssistant } from "../Permissions.ts";
import { addressOf } from "./Address.ts";
import { compositionModel, offersUse, Use } from "./Catalogue.ts";
import {
  ChooseModel,
  ModelChosen,
  ModelRequired,
  ProviderNotConnected,
  UseNotOffered,
} from "./ChooseModel.command.ts";
import { ClearModel, ModelCleared } from "./ClearModel.command.ts";
import {
  AddressRejected,
  ConnectProvider,
  KeyRequired,
  ProviderConnected,
} from "./ConnectProvider.command.ts";
import { DisconnectProvider, ProviderDisconnected } from "./DisconnectProvider.command.ts";
import { choiceOf, connectionOf, emptySetup, SetupState } from "./SetupState.ts";

/**
 * A workspace's own AI providers and the model it chose for each use: what
 * decides, per request, that a use asks the workspace's provider rather
 * than the server's model. Keyed by the workspace.
 */
export class Setup extends Domain.Aggregate("Setup", {
  id: WorkspaceId,
  state: SetupState,
  initial: emptySetup,
  commands: [ConnectProvider, DisconnectProvider, ChooseModel, ClearModel],
  keyOf: (cmd) => cmd.workspaceId,
  decide: {
    ConnectProvider: Effect.fn(function* (setup, cmd) {
      yield* memberThemself(configureAssistant, cmd.workspaceId);
      const checked = addressOf(cmd.provider, cmd.address);
      if (checked._tag === "Problem")
        return yield* AddressRejected.make({ problem: checked.problem });
      const kept = connectionOf(setup, cmd.provider);
      if (cmd.keyGeneration === null) {
        if (kept === undefined || kept.address !== checked.address)
          return yield* KeyRequired.make();
        return [];
      }

      return [
        ProviderConnected.make({
          provider: cmd.provider,
          address: checked.address,
          keyGeneration: cmd.keyGeneration,
        }),
      ];
    }),
    DisconnectProvider: Effect.fn(function* (setup, cmd) {
      yield* memberThemself(configureAssistant, cmd.workspaceId);

      const connection = connectionOf(setup, cmd.provider);
      if (connection === undefined) return [];
      const unset = Use.literals.filter((use) => choiceOf(setup, use)?.provider === cmd.provider);
      return [
        ProviderDisconnected.make({
          provider: cmd.provider,
          unset,
          keyGeneration: connection.keyGeneration,
        }),
      ];
    }),
    ChooseModel: Effect.fn(function* (setup, cmd) {
      yield* memberThemself(configureAssistant, cmd.workspaceId);
      if (connectionOf(setup, cmd.provider) === undefined) {
        return yield* ProviderNotConnected.make({ provider: cmd.provider });
      }
      if (!offersUse(cmd.provider, cmd.use))
        return yield* UseNotOffered.make({ provider: cmd.provider, use: cmd.use });
      const model = cmd.use === "composition" ? compositionModel : cmd.model;
      if (model === null) return yield* ModelRequired.make();

      const chosen = choiceOf(setup, cmd.use);
      if (chosen?.provider === cmd.provider && chosen.model === model) return [];
      return [ModelChosen.make({ use: cmd.use, provider: cmd.provider, model })];
    }),
    ClearModel: Effect.fn(function* (setup, cmd) {
      yield* memberThemself(configureAssistant, cmd.workspaceId);

      return choiceOf(setup, cmd.use) === undefined ? [] : [ModelCleared.make({ use: cmd.use })];
    }),
  },
  evolve: {
    ProviderConnected: (s, e) => ({
      ...s,
      connections: {
        ...s.connections,
        [e.provider]: { address: e.address, keyGeneration: e.keyGeneration },
      },
    }),
    ProviderDisconnected: (s, e) => ({
      connections: Record.remove(s.connections, e.provider),
      choices: Record.filter(s.choices, (_, key) => !e.unset.some((u) => u === key)),
    }),
    ModelChosen: (s, e) => ({
      ...s,
      choices: { ...s.choices, [e.use]: { provider: e.provider, model: e.model } },
    }),
    ModelCleared: (s, e) => ({ ...s, choices: Record.remove(s.choices, e.use) }),
  },
  reply: {
    ConnectProvider: (s) => ({
      connections: Record.map(s.connections, ({ address }) => address),
    }),
  },
}) {}
