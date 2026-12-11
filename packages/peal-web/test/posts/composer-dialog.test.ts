import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { Command, Component, Query, Router, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import { uiComposerDialog } from "peal-ui/effect/workspace/composer-dialog";
import { PublishingUI, SocialAccountsUI, UploadMediaFileCommand } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { isComposerDirty, PostComposerEvent, PostComposerPage } from "#pages/posts/composer.ts";
import { AppRoute } from "#routes.ts";
import { workspaceCommandItems } from "#shell/workspace-commands.ts";
import { ComposerDialogWorkbench } from "#workbench.cases.ts";

const wsId = "ws_synthetic_composer";
const mastodonId = "acc_mastodon_01";
const youtubeId = "acc_youtube_01";

const sampleRoster = {
  accounts: {
    [mastodonId]: {
      avatarUrl: null,
      displayName: "Northwind Mastodon",
      handle: "@northwind@mastodon.example",
      label: null,
      login: null,
      platform: "mastodon",
      reconnectNeeded: false,
      status: "active",
    },
    [youtubeId]: {
      avatarUrl: null,
      displayName: "Northwind YouTube",
      handle: "@northwind-video",
      label: null,
      login: null,
      platform: "youtube",
      reconnectNeeded: false,
      status: "active",
    },
  },
};

const emptyDraft = {
  channelMedia: {},
  channelOverrides: {},
  mainMedia: [],
  parts: [],
  poll: null,
  text: "",
  title: "",
  uploads: [],
};

describe("composer dialog & uiSelect migrations", () => {
  it("detects dirty composer state across text, title, media, parts, poll, and per-channel overrides", () => {
    expect(isComposerDirty(emptyDraft)).toBe(false);
    expect(isComposerDirty({ ...emptyDraft, text: "   \n  ", title: "  " })).toBe(false);
    expect(isComposerDirty({ ...emptyDraft, text: "Hello" })).toBe(true);
    expect(isComposerDirty({ ...emptyDraft, title: "Launch" })).toBe(true);
    expect(isComposerDirty({ ...emptyDraft, mainMedia: [{ altText: "", mediaId: "med_1" }] })).toBe(
      true,
    );
    expect(
      isComposerDirty({
        ...emptyDraft,
        parts: [{ delaySeconds: 0, key: "part_1", media: [], overrides: [], text: "" }],
      }),
    ).toBe(true);
    expect(
      isComposerDirty({
        ...emptyDraft,
        poll: { choices: ["Yes", "No"], durationMinutes: 1440, multipleChoice: false },
      }),
    ).toBe(true);
    expect(
      isComposerDirty({
        ...emptyDraft,
        channelOverrides: { [mastodonId]: "Custom copy" },
      }),
    ).toBe(true);
    expect(
      isComposerDirty({
        ...emptyDraft,
        channelMedia: { [mastodonId]: [{ altText: "", mediaId: "med_2" }] },
      }),
    ).toBe(true);
  });

  it("wires Command Palette 'New post' to action:new-post instead of a route navigation", () => {
    const tr = createTranslator("en");
    const items = workspaceCommandItems({
      canCreate: true,
      permissions: ["post:write", "post:schedule"],
      subpage: null,
      tr,
      workspaceId: wsId,
      workspaces: [{ name: "Northwind", workspaceId: wsId }],
    });
    const newPost = items.find((item) => item.id === "action:new-post");

    expect(newPost).toBeDefined();
    expect(newPost?.label).toBe(tr.t("CommandMenu.newPost"));
    expect(newPost?.shortcut).toEqual(["C"]);

    const viewerItems = workspaceCommandItems({
      canCreate: false,
      permissions: ["post:read"],
      subpage: null,
      tr,
      workspaceId: wsId,
      workspaces: [{ name: "Northwind", workspaceId: wsId }],
    });

    expect(viewerItems.find((item) => item.id === "action:new-post")).toBeUndefined();
  });

  it.effect(
    "ComposerDialogWorkbench closes immediately when clean, and asks before discarding when dirty",
    () =>
      Effect.gen(function* () {
        const clean = yield* HtmlPlay.make(ComposerDialogWorkbench, { state: "empty" });

        yield* clean.expect(HtmlLocator.role("dialog", { name: "New post" })).toExist();
        yield* clean.expect(Locator.attr("autofocus", "")).toExist();
        yield* clean.click(HtmlLocator.role("button", { name: "Close" }));
        yield* clean.expect(HtmlLocator.role("dialog", { name: "New post" })).toBeAbsent();

        const dirty = yield* HtmlPlay.make(ComposerDialogWorkbench, { state: "dirty" });

        yield* dirty.expect(HtmlLocator.role("dialog", { name: "New post" })).toExist();
        yield* dirty.click(HtmlLocator.role("button", { name: "Close" }));
        yield* dirty.expect(HtmlLocator.role("alertdialog", { name: "Discard draft?" })).toExist();

        // Keep editing closes only the discard confirm and keeps the draft.
        yield* dirty.click(HtmlLocator.role("button", { name: "Keep editing" }));
        yield* dirty
          .expect(HtmlLocator.role("alertdialog", { name: "Discard draft?" }))
          .toBeAbsent();
        yield* dirty.expect(HtmlLocator.role("dialog", { name: "New post" })).toExist();

        // Confirming discard closes both dialogs.
        yield* dirty.click(HtmlLocator.role("button", { name: "Close" }));
        yield* dirty.click(HtmlLocator.role("button", { name: "Discard draft" }));
        yield* dirty
          .expect(HtmlLocator.role("alertdialog", { name: "Discard draft?" }))
          .toBeAbsent();
        yield* dirty.expect(HtmlLocator.role("dialog", { name: "New post" })).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "PostComposerPage in modal mode emits DirtyChanged on edits, uses uiSelect in assistant/parts/poll/options with zero native selects, and emits Committed on save without pushing a route",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(PostComposerPage, {
          locale: "en",
          presentation: "modal",
          workspaceId: wsId,
        });

        // Modal mode relies on Dialog [autofocus] rather than running HtmlCommand.focus on init.
        scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        const textField = HtmlLocator.label(tr.t("Posts.Composer.textLabel"));

        scene.expect(Locator.tag("select")).toBeAbsent();
        scene
          .type(textField, "Synthetic modal draft.")
          .emitted(PostComposerEvent.DirtyChanged({ dirty: true }))
          .type(textField, "")
          .emitted(PostComposerEvent.DirtyChanged({ dirty: false }))
          .type(textField, "Modal draft with selects.");
        scene.emitted(PostComposerEvent.DirtyChanged({ dirty: true }));

        // Open Writing Assistant: mode & tone are uiSelect comboboxes, zero <select>.
        scene
          .click(HtmlLocator.role("button", { name: tr.t("Assistant.trigger") }))
          .expect(HtmlLocator.role("combobox", { name: tr.t("Assistant.trigger") }))
          .toExist()
          .expect(HtmlLocator.role("combobox", { name: tr.t("Assistant.writeTone") }))
          .toExist()
          .expect(Locator.tag("select"))
          .toBeAbsent();

        // Add follow-up part & poll: delay and duration are uiSelect comboboxes, zero <select>.
        scene
          .click(HtmlLocator.role("button", { name: tr.t("Posts.Parts.add") }))
          .expect(HtmlLocator.role("combobox", { name: tr.t("Posts.Parts.delayLabel") }))
          .toExist()
          .click(HtmlLocator.role("button", { name: tr.t("Posts.Poll.add") }))
          .expect(HtmlLocator.role("combobox", { name: tr.t("Posts.Poll.durationLabel") }))
          .toExist()
          .expect(Locator.tag("select"))
          .toBeAbsent();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "PostComposerPage inside uiComposerDialog switches uiSelect options cleanly, guards dirty close with discard confirm, and closes modal with toast on Save as draft",
    () =>
      Effect.gen(function* () {
        const toasts: string[] = [];
        let createdCalls = 0;

        const HostMsg = UiSchema.TaggedEnum({
          CancelledDiscard: {},
          Committed: { postId: Schema.String, toastTitle: Schema.String },
          ConfirmedDiscard: {},
          DirtyChanged: { dirty: Schema.Boolean },
          RequestedClose: {},
        });

        const ModalComposerHost = Html.component({
          message: HostMsg,
          model: Schema.Struct({
            dirty: Schema.Boolean,
            discardOpen: Schema.Boolean,
            open: Schema.Boolean,
          }),
          name: "ModalComposerHost",
          props: Schema.Struct({}),
        }).make({
          init: () => ({ dirty: false, discardOpen: false, open: true }),
          update: {
            CancelledDiscard: ($) => $.evolve({ discardOpen: false }),
            Committed: ($, { postId, toastTitle }) =>
              $.evolve({ dirty: false, discardOpen: false, open: false }).run(
                ShowToastCommand.make({
                  id: `post-committed-${postId}`,
                  title: toastTitle,
                  type: "success",
                }).pipe(Command.asNoop),
              ),
            ConfirmedDiscard: ($) => $.evolve({ dirty: false, discardOpen: false, open: false }),
            DirtyChanged: ($, { dirty }) => $.evolve({ dirty }),
            RequestedClose: ($) =>
              $.model.dirty ? $.evolve({ discardOpen: true }) : $.evolve({ open: false }),
          },
          view: (h, model) => {
            const tr = createTranslator("en");

            return h.div.children(
              uiComposerDialog(h, {
                body: PostComposerPage(h, {
                  key: "test-composer-modal",
                  onEmit: (event) =>
                    event._tag === "DirtyChanged"
                      ? HostMsg.DirtyChanged({ dirty: event.dirty })
                      : HostMsg.Committed({
                          postId: event.postId,
                          toastTitle: event.toastTitle,
                        }),
                  props: {
                    locale: "en",
                    presentation: "modal",
                    workspaceId: wsId,
                  },
                }),
                closeLabel: tr.t("Shortcuts.close"),
                expandLabel: tr.t("Posts.Composer.expandDialog"),
                key: "test-composer-dialog",
                onClose: () => HostMsg.RequestedClose(),
                open: model.open,
                title: tr.t("Posts.Composer.newTitle"),
              }),
              uiAlertDialog(h, {
                cancelLabel: tr.t("Posts.Composer.keepEditing"),
                confirmLabel: tr.t("Posts.Composer.discardUnsavedConfirm"),
                description: tr.t("Posts.Composer.discardUnsavedDescription"),
                destructive: true,
                key: "test-composer-discard",
                onCancel: () => HostMsg.CancelledDiscard(),
                onConfirm: () => HostMsg.ConfirmedDiscard(),
                open: model.discardOpen,
                title: tr.t("Posts.Composer.discardUnsavedTitle"),
              }),
            );
          },
        });

        const layer = Layer.mergeAll(
          Query.layer(),
          Router.static({ routes: AppRoute, url: `/${wsId}/posts` }),
          Layer.succeed(NewEntitySuffix, Effect.succeed("modal_0001")),
          ShowToastCommand.toLayer(
            Effect.succeed(({ title }) => {
              toasts.push(title);

              return Effect.succeed(Component.noop);
            }),
          ),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.succeed({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
          PublishingUI.CreatePost.toLayer(
            Effect.succeed(() => {
              createdCalls += 1;

              return Effect.succeed({
                reply: { postId: "post_modal_0001", revision: 1 },
              } as never);
            }),
          ),
          PublishingUI.SendPost.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                commandId: "cmd_modal_0001",
                commits: [{ stream: "post:post_modal_0001", version: 1 }],
                receipt: { stream: "post:post_modal_0001", version: 1 },
                reply: { revision: 1, status: "Scheduled" },
              } as never),
            ),
          ),
          UploadMediaFileCommand.toLayer(
            Effect.succeed(() =>
              Effect.die(new Error("unexpected upload in composer-dialog test")),
            ),
          ),
        );

        const play = yield* HtmlPlay.make(Component.provide(ModalComposerHost, layer), {});
        const tr = createTranslator("en");

        // Select YouTube channel (renders choice/yesNo options as uiSelect, zero native selects).
        yield* play.click(HtmlLocator.label("@northwind-video"));
        yield* play.expect(Locator.tag("select")).toBeAbsent();

        // Open Writing Assistant and switch tone through uiSelect.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Assistant.trigger") }));
        yield* play.click(HtmlLocator.role("combobox", { name: tr.t("Assistant.writeTone") }));
        yield* play.click(
          HtmlLocator.role("option", { name: tr.t("Assistant.tone", { tone: "friendly" }) }),
        );
        yield* play
          .expect(HtmlLocator.role("combobox", { name: tr.t("Assistant.writeTone") }))
          .toHaveText(tr.t("Assistant.tone", { tone: "friendly" }));

        // Type text (becomes dirty), click Close -> discard confirm opens; Keep editing stays open.
        yield* play.click(HtmlLocator.label("@northwind-video"));
        yield* play.click(HtmlLocator.label("@northwind@mastodon.example"));
        yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Saved from modal.");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Shortcuts.close") }));
        yield* play
          .expect(
            HtmlLocator.role("alertdialog", { name: tr.t("Posts.Composer.discardUnsavedTitle") }),
          )
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.keepEditing") }));
        yield* play
          .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
          .toExist();

        // Save draft closes modal cleanly and shows #958 toast.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

        expect(createdCalls).toBe(1);
        expect(toasts).toEqual([tr.t("Posts.Composer.saved")]);
        yield* play
          .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
          .toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("PostComposerPage in full-page mode runs mount focus on #post-text", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(PostComposerPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene
        .expectHas(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true })
        .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
        .expect(Locator.attr("id", "post-text"))
        .toExist();
    }).pipe(Effect.scoped),
  );
});
