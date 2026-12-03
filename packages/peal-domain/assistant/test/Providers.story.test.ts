import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { ImpersonationRefused } from "../src/ImpersonationRefused.rejection.ts";
import { Choices } from "../src/Provider/Choices.view.ts";
import {
  ChooseModel,
  ModelChosen,
  ModelRequired,
  ProviderNotConnected,
  UseNotOffered,
} from "../src/Provider/ChooseModel.command.ts";
import { ClearModel, ModelCleared } from "../src/Provider/ClearModel.command.ts";
import {
  AddressRejected,
  ConnectProvider,
  KeyRequired,
  ProviderConnected,
} from "../src/Provider/ConnectProvider.command.ts";
import {
  DisconnectProvider,
  ProviderDisconnected,
} from "../src/Provider/DisconnectProvider.command.ts";
import { Keys } from "../src/Provider/Keys.external.ts";
import { Providers } from "../src/Provider/Providers.view.ts";
import {
  as,
  asStaffActingAsAlice,
  chosen,
  connected,
  manager,
  setup,
  story,
  user,
  ws,
} from "./fixtures.ts";

const connect = (
  address: string | null,
  keyGeneration: number | null,
  provider: "openai" | "elevenlabs" | "shotstack" = "openai",
) => ConnectProvider.make({ workspaceId: ws, provider, address, keyGeneration });

describe("connecting a workspace's own provider", () => {
  it.effect(
    "connects at the provider's own address, with the key the store sealed, never the key itself",
    () =>
      story(
        as(manager),
        Story.when(connect(null, 1)),
        Story.then(setup, connected()),
        Story.replied({ connections: { openai: "https://api.openai.com/v1" } }),
        Story.view(Providers, setup, {
          connections: { openai: { address: "https://api.openai.com/v1" } },
          choices: {},
        }),
      ),
  );

  it.effect("keeps the key only while the address stays exactly the same", () =>
    story(
      Story.given(setup, connected()),
      as(manager),
      // Saved again without a key, at the same address (its final slash dropped): nothing changes.
      Story.when(connect("https://api.openai.com/v1/", null)),
      Story.then(setup),
      // At another address, the key must be given again.
      Story.when(connect("https://proxy.example.com/v1", null)),
      Story.rejected(KeyRequired.make()),
      Story.when(connect("https://proxy.example.com/v1", 2)),
      Story.then(
        setup,
        ProviderConnected.make({
          provider: "openai",
          address: "https://proxy.example.com/v1",
          keyGeneration: 2,
        }),
      ),
    ),
  );

  it.effect(
    "refuses an address that is not HTTPS on the default port without credentials or query",
    () =>
      story(
        as(manager),
        Story.when(connect("http://api.example.com", 1)),
        Story.rejected(AddressRejected.make({ problem: "notHttps" })),
        Story.when(connect("https://api.example.com:8443", 1)),
        Story.rejected(AddressRejected.make({ problem: "port" })),
        Story.when(connect("https://user:pw@api.example.com", 1)),
        Story.rejected(AddressRejected.make({ problem: "credentials" })),
        Story.when(connect("https://api.example.com/v1?x=1", 1)),
        Story.rejected(AddressRejected.make({ problem: "query" })),
        Story.when(connect("https://api.example.com", 1, "elevenlabs")),
        Story.rejected(AddressRejected.make({ problem: "fixedAddress" })),
      ),
  );

  it.effect("needs assistant:configure, and refuses staff acting as a member", () =>
    story(
      as(user),
      Story.when(connect(null, 1)),
      Story.rejected(MissingPermission.make({ permission: "assistant:configure" })),
      asStaffActingAsAlice(),
      Story.when(connect(null, 1)),
      Story.rejected(ImpersonationRefused.make()),
    ),
  );
});

describe("choosing a model for a use", () => {
  it.effect("chooses a connected provider that offers the use; slideshows take no model", () =>
    story(
      Story.given(
        setup,
        connected(),
        connected("shotstack", "https://api.shotstack.io/edit/stage"),
      ),
      as(manager),
      Story.when(
        ChooseModel.make({ workspaceId: ws, use: "text", provider: "openai", model: "model-1" }),
      ),
      Story.then(setup, chosen("text")),
      Story.when(
        ChooseModel.make({
          workspaceId: ws,
          use: "composition",
          provider: "shotstack",
          model: null,
        }),
      ),
      Story.then(
        setup,
        ModelChosen.make({ use: "composition", provider: "shotstack", model: "edit" }),
      ),
      Story.view(Choices, setup, { own: ["text", "composition"] }),
    ),
  );

  it.effect("refuses a provider not connected, a use it does not offer, and a missing model", () =>
    story(
      Story.given(setup, connected()),
      as(manager),
      Story.when(
        ChooseModel.make({ workspaceId: ws, use: "text", provider: "anthropic", model: "model-1" }),
      ),
      Story.rejected(ProviderNotConnected.make({ provider: "anthropic" })),
      Story.when(
        ChooseModel.make({ workspaceId: ws, use: "video", provider: "openai", model: "model-1" }),
      ),
      Story.rejected(UseNotOffered.make({ provider: "openai", use: "video" })),
      Story.when(
        ChooseModel.make({ workspaceId: ws, use: "text", provider: "openai", model: null }),
      ),
      Story.rejected(ModelRequired.make()),
    ),
  );

  it.effect("clears a use's choice, and clearing none does nothing", () =>
    story(
      Story.given(setup, connected(), chosen("text")),
      as(manager),
      Story.when(ClearModel.make({ workspaceId: ws, use: "text" })),
      Story.then(setup, ModelCleared.make({ use: "text" })),
      Story.when(ClearModel.make({ workspaceId: ws, use: "text" })),
      Story.then(setup),
      Story.view(Choices, setup, { own: [] }),
    ),
  );
});

describe("removing a provider", () => {
  it.effect("unsets every use chosen on it and discards its key", () =>
    story(
      Story.given(setup, connected(), chosen("text"), chosen("image")),
      as(manager),
      Story.when(DisconnectProvider.make({ workspaceId: ws, provider: "openai" })),
      Story.then(
        setup,
        ProviderDisconnected.make({
          provider: "openai",
          unset: ["text", "image"],
          keyGeneration: 1,
        }),
      ),
      // Up to the key it removed: one sealed since for a new connection stays.
      Story.call(Keys.discard, { workspaceId: ws, provider: "openai", upTo: 1 }),
      Story.succeed(Keys.discard, {}),
      Story.view(Choices, setup, { own: [] }),
      // Removing it again does nothing.
      Story.when(DisconnectProvider.make({ workspaceId: ws, provider: "openai" })),
      Story.then(setup),
    ),
  );
});
