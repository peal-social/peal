import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Ref, Stream } from "effect";
import { Component, Query } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { maxSkillName } from "peal-domain-agent/Limits";
import { SkillId } from "peal-domain-agent/Skill/Skill";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AgentUI, AssistantUI } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { AgentSettingsPage, AssistantSettingsPage } from "#pages/settings/messaging-ai.ts";

const wsId = WorkspaceId.make("ws_00000000000000000000000000000001");
const userId = UserId.make("usr_0000000000000000000000000000001");
const fakeReceipt = { stream: "test", version: 1 } as const;
const fakeVoidCommandReply = () =>
  Effect.succeed({
    commandId: "cmd_test",
    commits: [fakeReceipt],
    receipt: fakeReceipt,
    reply: undefined as void,
  });
const fakeSkillsCommandReply = () =>
  Effect.succeed({
    commandId: "cmd_test",
    commits: [fakeReceipt],
    receipt: fakeReceipt,
    reply: { skills: [] },
  });
const unexpectedCommand = () => Effect.die(new Error("unexpected command call in test"));

const AssistantPage = Component.provide(
  AssistantSettingsPage,
  Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
);

const AgentPage = Component.provide(
  AgentSettingsPage,
  Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
);

describe("AssistantSettingsPage", () => {
  it("lists connected providers in catalogue order, validates addresses client-side, and picks suggested models", async () => {
    await Effect.gen(function* () {
      const chosen = yield* Ref.make<
        readonly {
          readonly model: string | null;
          readonly provider: string;
          readonly use: string;
        }[]
      >([]);

      const layer = Layer.mergeAll(
        AssistantUI.Providers.toLayer(
          Effect.succeed(
            () =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  choices: {},
                  connections: {
                    anthropic: { address: "https://api.anthropic.com", keyGeneration: 1 },
                    shotstack: { address: "https://api.shotstack.io/edit/stage", keyGeneration: 1 },
                  },
                }),
              }) as never,
          ),
        ),
        AssistantUI.ConnectProvider.toLayer(Effect.succeed(unexpectedCommand)),
        AssistantUI.DisconnectProvider.toLayer(Effect.succeed(unexpectedCommand)),
        AssistantUI.ClearModel.toLayer(Effect.succeed(unexpectedCommand)),
        AssistantUI.ChooseModel.toLayer(
          Effect.succeed(({ input }) =>
            Ref.update(chosen, (all) => [
              ...all,
              { model: input.model, provider: input.provider, use: input.use },
            ]).pipe(Effect.flatMap(fakeVoidCommandReply)),
          ),
        ),
        Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(Component.provide(AssistantPage, layer), {
        locale: "en",
        workspaceId: wsId,
      });

      // Connected providers display human names + own/sandbox notes
      yield* play.expect(Locator.text("Anthropic")).toExist();
      yield* play.expect(Locator.text("At its own address.")).toExist();
      yield* play.expect(Locator.text("Shotstack")).toExist();
      yield* play
        .expect(Locator.text("In its sandbox: free, and every video watermarked."))
        .toExist();

      // Initial connectable provider is OpenAI; typing a non-HTTPS address fails client-side via connectionRequestOf
      yield* play.type(HtmlLocator.label("Key"), "sk-synthetic-123456");
      yield* play.type(HtmlLocator.label("Address"), "http://ai.example.com/v1");
      yield* play.click(HtmlLocator.role("button", { name: "Connect a provider" }));
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("The address must be HTTPS, on the default port (443).");

      // Clicking a suggested model chip populates model input and submits ChooseModel
      yield* play.click(HtmlLocator.role("button", { name: "claude-sonnet-5-5" }));
      yield* play.click(HtmlLocator.role("button", { name: "Save" }));

      const picks = yield* Ref.get(chosen);

      assert.strictEqual(picks.length, 1);
      assert.strictEqual(picks[0]?.provider, "anthropic");
      assert.strictEqual(picks[0]?.use, "text");
      assert.strictEqual(picks[0]?.model, "claude-sonnet-5-5");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});

describe("AgentSettingsPage", () => {
  it("validates skill drafts with skill-draft limits and edits existing skills via EditSkill", async () => {
    await Effect.gen(function* () {
      const edited = yield* Ref.make<
        readonly {
          readonly instructions: string | null;
          readonly name: string | null;
          readonly skillId: string;
        }[]
      >([]);
      const existingSkillId = SkillId.make("skl_000000000000000000000000000001");
      const updatedAt = DateTime.makeUnsafe("2026-06-15T07:00:00Z");

      const layer = Layer.mergeAll(
        AgentUI.PersonalSkills.toLayer(
          Effect.succeed(
            () =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  skills: [
                    {
                      authorId: userId,
                      instructions: "Keep posts concise and clear.",
                      name: "release-notes",
                      scope: "personal" as const,
                      skillId: existingSkillId,
                      updatedAt,
                    },
                  ],
                }),
              }) as never,
          ),
        ),
        AgentUI.WorkspaceSkills.toLayer(
          Effect.succeed(
            () =>
              Stream.make({
                cursor: 1,
                state: Option.some({ skills: [] }),
              }) as never,
          ),
        ),
        AgentUI.CreateSkill.toLayer(Effect.succeed(unexpectedCommand)),
        AgentUI.DeleteSkill.toLayer(Effect.succeed(unexpectedCommand)),
        AgentUI.EditSkill.toLayer(
          Effect.succeed(({ input }) =>
            Ref.update(edited, (all) => [
              ...all,
              {
                instructions: input.instructions,
                name: input.name,
                skillId: input.skillId,
              },
            ]).pipe(Effect.flatMap(fakeSkillsCommandReply)),
          ),
        ),
        Layer.succeed(NewEntitySuffix, Effect.succeed("synthetic_0001")),
        Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(Component.provide(AgentPage, layer), {
        locale: "en",
        userId,
        workspaceId: wsId,
      });

      // Empty draft disables Save
      yield* play.expect(HtmlLocator.role("button", { name: "Save" })).toBeDisabled();

      // Clicking Edit loads the skill via draftOf
      yield* play.click(HtmlLocator.role("button", { name: "Edit" }));
      yield* play.expect(HtmlLocator.label("Name")).toHaveValue("release-notes");
      yield* play
        .expect(HtmlLocator.label("Instructions"))
        .toHaveValue("Keep posts concise and clear.");

      // Over-limit name triggers skillProblemsOf warning and disables Save
      yield* play.type(HtmlLocator.label("Name"), "a".repeat(maxSkillName + 1));
      yield* play.expect(HtmlLocator.role("button", { name: "Save" })).toBeDisabled();

      yield* play.expect(Locator.attr("data-slot", "list-frame")).toBeAbsent();
      yield* play
        .expect(HtmlLocator.role("button", { name: "Edit" }))
        .toHaveAttribute("data-size", "icon-sm");
      yield* play
        .expect(HtmlLocator.role("button", { name: "Delete" }))
        .toHaveAttribute("data-size", "icon-sm");

      // Valid edit dispatches AgentUI.EditSkill
      yield* play.type(HtmlLocator.label("Name"), "launch-notes");
      yield* play.click(HtmlLocator.role("button", { name: "Save" }));

      const calls = yield* Ref.get(edited);

      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0]?.skillId, existingSkillId);
      assert.strictEqual(calls[0]?.name, "launch-notes");
      assert.strictEqual(calls[0]?.instructions, "Keep posts concise and clear.");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});
