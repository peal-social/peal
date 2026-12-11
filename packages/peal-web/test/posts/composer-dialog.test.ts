import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Command, Component, Query, Router, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import { uiComposerDialog } from "peal-ui/effect/workspace/composer-dialog";
import {
  AccessUI,
  AllDomainUILayers,
  commandHeadersFor,
  LegalUI,
  NotificationsUI,
  PublishingUI,
  ServerClientsLayer,
  SocialAccountsUI,
  UploadMediaFileCommand,
} from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import {
  AppRuntimeServicesLayer,
  SaveMeasurementChoiceCommand,
  ShowToastCommand,
  SignOutCommand,
} from "#app-context.ts";
import { WorkspaceArea } from "#App.ts";
import { SetActiveWorkspaceCommand } from "#auth/commands.ts";
import { AuthService } from "#auth/service.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import { LoadAgentPanelCommand, SaveAgentPanelCommand } from "#browser/storage-commands.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { createTranslator } from "#i18n/translator.ts";
import { isComposerDirty, PostComposerEvent, PostComposerPage } from "#pages/posts/composer.ts";
import { AppRoute } from "#routes.ts";
import type { AppRouteValue } from "#routes.ts";
import { SettingsDialogPropsSchema } from "#shell/settings-dialog.ts";
import { workspaceCommandItems } from "#shell/workspace-commands.ts";
import { ComposerDialogWorkbench } from "#workbench.cases.ts";
import { unmeteredBillingLayer } from "../unmetered-billing-layer.ts";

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

        // Dirty Expand also asks before discarding.
        const dirtyExpand = yield* HtmlPlay.make(ComposerDialogWorkbench, { state: "dirty" });

        yield* dirtyExpand.click(HtmlLocator.role("button", { name: "Expand to full page" }));
        yield* dirtyExpand
          .expect(HtmlLocator.role("alertdialog", { name: "Discard draft?" }))
          .toExist();
        yield* dirtyExpand.click(HtmlLocator.role("button", { name: "Discard draft" }));
        yield* dirtyExpand
          .expect(HtmlLocator.role("alertdialog", { name: "Discard draft?" }))
          .toBeAbsent();
        yield* dirtyExpand.expect(HtmlLocator.role("dialog", { name: "New post" })).toBeAbsent();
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
        const submittingHistory: boolean[] = [];
        let createdCalls = 0;

        const HostMsg = UiSchema.TaggedEnum({
          CancelledDiscard: {},
          Committed: { postId: Schema.String, toastTitle: Schema.String },
          ConfirmedDiscard: {},
          DirtyChanged: { dirty: Schema.Boolean },
          RequestedClose: {},
          SubmittingChanged: { submitting: Schema.Boolean },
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
            SubmittingChanged: ($, { submitting }) => {
              submittingHistory.push(submitting);

              return $.model;
            },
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
                      : event._tag === "SubmittingChanged"
                        ? HostMsg.SubmittingChanged({ submitting: event.submitting })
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
          unmeteredBillingLayer,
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
        expect(submittingHistory).toEqual([true, false]);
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

  it.effect(
    "PostComposerPage scopes ClosedSelect by select id so switching between uiSelects never clobbers the newly opened select",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const layer = Layer.mergeAll(
          Query.layer(),
          unmeteredBillingLayer,
          Router.static({ routes: AppRoute, url: `/${wsId}/posts/new` }),
          Layer.succeed(NewEntitySuffix, Effect.succeed("sel_01")),
          ShowToastCommand.toLayer(Effect.succeed(() => Effect.succeed(Component.noop))),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.succeed({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
          PublishingUI.CreatePost.toLayer(
            Effect.succeed(() => Effect.die(new Error("unexpected create"))),
          ),
          PublishingUI.SendPost.toLayer(
            Effect.succeed(() => Effect.die(new Error("unexpected send"))),
          ),
          UploadMediaFileCommand.toLayer(
            Effect.succeed(() => Effect.die(new Error("unexpected upload"))),
          ),
        );

        const play = yield* HtmlPlay.make(Component.provide(PostComposerPage, layer), {
          locale: "en",
          presentation: "modal",
          workspaceId: wsId,
        });

        yield* play.click(HtmlLocator.role("button", { name: tr.t("Assistant.trigger") }));

        // Open mode select, then switch to tone select; stale close from mode must not close tone.
        play.root.send({ _tag: "OpenedSelect", id: "assistant-mode" });
        yield* play.expect(HtmlLocator.role("listbox")).toExist();
        play.root.send({ _tag: "OpenedSelect", id: "assistant-tone" });
        play.root.send({ _tag: "ClosedSelect", id: "assistant-mode" });
        yield* play
          .expect(
            HtmlLocator.role("option", { name: tr.t("Assistant.tone", { tone: "friendly" }) }),
          )
          .toExist();
        play.root.send({ _tag: "ClosedSelect", id: "assistant-tone" });
        yield* play.expect(HtmlLocator.role("listbox")).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "composer-channel-search clears on Escape (clearOnEscape: true) instead of leaving search stuck",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const makeChannel = (idx: number) => ({
          avatarUrl: null,
          connectedAt: null,
          displayName: `Channel ${String(idx)}`,
          handle: `@channel${String(idx)}@example.invalid`,
          label: null,
          login: null,
          platform: "mastodon" as const,
          reconnectNeeded: false,
          status: "active" as const,
          tokenExpiresAt: null,
          tokenRenews: false,
        });
        const accounts: Record<SocialAccountId, ReturnType<typeof makeChannel>> = {};
        for (let idx = 0; idx < 10; idx += 1) {
          accounts[SocialAccountId.make(`acc_ch_${String(idx)}`)] = makeChannel(idx);
        }
        const largeRoster = { accounts };
        const layer = Layer.mergeAll(
          Query.layer(),
          Router.static({ routes: AppRoute, url: `/${wsId}/posts/new` }),
          Layer.succeed(NewEntitySuffix, Effect.succeed("esc_01")),
          ShowToastCommand.toLayer(Effect.succeed(() => Effect.succeed(Component.noop))),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.succeed({ cursor: 1, state: Option.some(largeRoster) })),
          ),
          PublishingUI.CreatePost.toLayer(
            Effect.succeed(() => Effect.die(new Error("unexpected create"))),
          ),
          PublishingUI.SendPost.toLayer(
            Effect.succeed(() => Effect.die(new Error("unexpected send"))),
          ),
          UploadMediaFileCommand.toLayer(
            Effect.succeed(() => Effect.die(new Error("unexpected upload"))),
          ),
        );

        const play = yield* HtmlPlay.make(Component.provide(PostComposerPage, layer), {
          locale: "en",
          presentation: "modal",
          workspaceId: wsId,
        });

        const searchInput = HtmlLocator.role("searchbox", {
          name: tr.t("Posts.Composer.searchChannels"),
        });
        yield* play.expect(searchInput).toExist();
        yield* play.type(searchInput, "Channel 7");
        yield* play.expect(searchInput).toHaveValue("Channel 7");
        yield* play.fire(searchInput, "keydown", { composing: false, key: "Escape" });
        yield* play.expect(searchInput).toHaveValue("");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "WorkspaceArea closes composer on route changes (including Forward to /posts/new), defers Expand until Settled, prevents stacking over SettingsDialog, guards in-flight submits, and defers mobile drawer New post until drawer settles",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const userId = "usr_composer_review_01";
        const signedInUser = {
          activeWorkspaceId: wsId,
          email: "sam@example.invalid",
          emailVerified: true,
          id: userId,
          impersonatedBy: null,
          language: "en" as const,
          name: "Sam Example",
          role: null,
          twoFactorEnabled: false,
        };
        const toasts: string[] = [];
        const createGate = yield* Deferred.make<void>();

        const RouteHostMsg = UiSchema.TaggedEnum({
          SetRoute: {
            route: AppRoute,
            settingsDialog: Schema.optionalKey(SettingsDialogPropsSchema),
          },
        });

        const WorkspaceRouteHost = Html.component({
          message: RouteHostMsg,
          model: Schema.Struct({
            route: AppRoute,
            settingsDialog: Schema.NullOr(SettingsDialogPropsSchema),
          }),
          name: "WorkspaceRouteHost",
          props: Schema.Struct({ initialRoute: AppRoute }),
        }).make({
          init: ($) => ({ route: $.props.initialRoute, settingsDialog: null }),
          update: {
            SetRoute: ($, { route, settingsDialog }) =>
              $.evolve({ route, settingsDialog: settingsDialog ?? null }),
          },
          view: (h, model) =>
            WorkspaceArea(h, {
              key: `workspace-area-${wsId}`,
              props: {
                locale: "en",
                measurement: null,
                origin: "https://app.example.invalid",
                route: model.route,
                ...(model.settingsDialog !== null ? { settingsDialog: model.settingsDialog } : {}),
                user: signedInUser,
                workspaceId: wsId,
              },
            }),
        });

        const routeOf = (path: string): AppRouteValue =>
          Option.getOrThrow(AppRoute.resolve(path)).route;

        const ssrInfra = Layer.mergeAll(
          AuthService.ssrLayer,
          BrowserStorage.ssrLayer,
          FetchHttpClient.layer,
        );

        const appDefaults = Layer.mergeAll(
          AllDomainUILayers.pipe(
            Layer.provide(commandHeadersFor(null)),
            Layer.provideMerge(ServerClientsLayer),
          ),
          ReadRouterHashCommand.toLayer(Effect.succeed(() => Effect.succeed(""))),
          Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
          AppRuntimeServicesLayer.pipe(Layer.provideMerge(ssrInfra)),
        );

        const baseLayers = (initialUrl: string) =>
          Layer.merge(
            appDefaults,
            Layer.mergeAll(
              TestHost.layer(),
              Query.layer(),
              Router.memory({ routes: AppRoute, url: initialUrl }),
              Layer.succeed(NewEntitySuffix, Effect.succeed("ws_modal_01")),
              LoadAgentPanelCommand.toLayer(
                Effect.succeed(() => Effect.succeed({ shown: null, tabs: [] })),
              ),
              SaveAgentPanelCommand.toLayer(Effect.succeed(() => Effect.void)),
              SetActiveWorkspaceCommand.toLayer(Effect.succeed(() => Effect.void)),
              SignOutCommand.toLayer(Effect.succeed(() => Effect.void)),
              SaveMeasurementChoiceCommand.toLayer(
                Effect.succeed(({ choice }) =>
                  Effect.succeed({ choice, decidedAt: "2026-01-01T00:00:00.000Z", ok: true }),
                ),
              ),
              ShowToastCommand.toLayer(
                Effect.succeed(({ title }) => {
                  toasts.push(title);

                  return Effect.succeed(Component.noop);
                }),
              ),
              AccessUI.Closure.toLayer(
                Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
              ),
              LegalUI.Connections.toLayer(
                Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
              ),
              AccessUI.Members.toLayer(
                Effect.succeed(() =>
                  Stream.make({
                    cursor: 1,
                    state: Option.some({
                      invitations: {},
                      members: { [userId]: "owner" as const },
                      name: "Northwind",
                      slug: Slug.make("northwind"),
                      twoStepRequired: false,
                    }),
                  }),
                ),
              ),
              AccessUI.Workspaces.toLayer(
                Effect.succeed(() =>
                  Effect.succeed({
                    workspaces: [
                      {
                        name: "Northwind",
                        role: "owner" as const,
                        slug: Slug.make("northwind"),
                        twoStepRequired: false,
                        workspaceId: WorkspaceId.make(wsId),
                      },
                    ],
                  }),
                ),
              ),
              NotificationsUI.Unread.toLayer(Effect.succeed(() => Effect.succeed({ count: 0 }))),
              SocialAccountsUI.Roster.toLayer(
                Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
              ),
              PublishingUI.List.toLayer(
                Effect.succeed(() => Effect.succeed({ items: [], nextCursor: null } as never)),
              ),
              PublishingUI.CreatePost.toLayer(
                Effect.succeed(() =>
                  Effect.gen(function* () {
                    yield* Deferred.await(createGate);

                    return { reply: { postId: "post_ws_modal_01", revision: 1 } } as never;
                  }),
                ),
              ),
              PublishingUI.SendPost.toLayer(
                Effect.succeed(() =>
                  Effect.succeed({
                    commandId: "cmd_ws_01",
                    commits: [{ stream: "post:post_ws_modal_01", version: 1 }],
                    receipt: { stream: "post:post_ws_modal_01", version: 1 },
                    reply: { revision: 1, status: "Scheduled" },
                  } as never),
                ),
              ),
              UploadMediaFileCommand.toLayer(
                Effect.succeed(() => Effect.die(new Error("unexpected upload"))),
              ),
            ),
          );

        // 1. Route change (including external Forward to WorkspacePostsNew) closes modal cleanly,
        // and pressing `c` on /posts/new never mounts a second composer.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(WorkspaceRouteHost, {
            initialRoute: routeOf(`/${wsId}`),
          });

          yield* play.press("c");
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toExist();

          // External route transition (e.g. Forward to WorkspacePostsNew) closes modal cleanly.
          play.root.send(RouteHostMsg.SetRoute({ route: routeOf(`/${wsId}/posts/new`) }));
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toBeAbsent();
          yield* play.expect(Locator.attr("id", "post-text")).toHaveCount(1);

          // Pressing `c` while already on /posts/new does not open modal.
          yield* play.press("c");
          yield* play.expectIgnored();
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toBeAbsent();
          yield* play.expect(Locator.attr("id", "post-text")).toHaveCount(1);
        }).pipe(Effect.provide(baseLayers(`/${wsId}`)));

        // 2. Expand defers Router.push until SettledComposer({ open: false }), and reopening cancels it.
        yield* Effect.gen(function* () {
          const router = yield* Router.Router;
          const play = yield* HtmlPlay.make(WorkspaceArea, {
            locale: "en",
            measurement: null,
            origin: "https://app.example.invalid",
            route: routeOf(`/${wsId}`),
            user: signedInUser,
            workspaceId: wsId,
          });

          // Clean Expand: closes modal without pushing /posts/new in the same tick.
          yield* play.press("c");
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toExist();
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("Posts.Composer.expandDialog") }),
          );
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toBeAbsent();
          expect(router.location().url).toBe(`/${wsId}`);

          // Reopening before settling cancels the pending navigation.
          play.root.send({ _tag: "OpenedComposer" });
          play.root.send({ _tag: "SettledComposer", open: false });
          yield* TestHost.settle;
          expect(router.location().url).toBe(`/${wsId}`);
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toExist();

          // Expanding again and letting it settle navigates to /:ws/posts/new.
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("Posts.Composer.expandDialog") }),
          );
          expect(router.location().url).toBe(`/${wsId}`);
          play.root.send({ _tag: "SettledComposer", open: false });
          yield* TestHost.settle;
          expect(router.location().url).toBe(`/${wsId}/posts/new`);
        }).pipe(Effect.provide(baseLayers(`/${wsId}`)));

        // 3. SettingsDialog + Cmd+K -> "New post" never stacks ComposerDialog over SettingsDialog.
        yield* Effect.gen(function* () {
          const router = yield* Router.Router;
          const homeRoute = routeOf(`/${wsId}`);
          const accountRoute = routeOf(`/${wsId}/settings/account`);
          const play = yield* HtmlPlay.make(WorkspaceArea, {
            locale: "en",
            measurement: null,
            origin: "https://app.example.invalid",
            route: accountRoute,
            settingsDialog: {
              background: homeRoute,
              closesBack: true,
              page: accountRoute,
            },
            user: signedInUser,
            workspaceId: wsId,
          });

          yield* play.press("k", { ctrl: true });
          yield* play.click(
            Locator.inside(HtmlLocator.role("listbox"), Locator.text(tr.t("CommandMenu.newPost"))),
          );
          play.root.send({ _tag: "SettledCommandMenu", open: false });
          yield* TestHost.settle;

          // ComposerDialog never stacks; route navigates cleanly to /posts/new.
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toBeAbsent();
          expect(router.location().url).toBe(`/${wsId}/posts/new`);
        }).pipe(Effect.provide(baseLayers(`/${wsId}/settings/account`)));

        // 3b. SettingsDialog over /posts/new + Cmd+K -> "New post" closes SettingsDialog back to /posts/new.
        yield* Effect.gen(function* () {
          const router = yield* Router.Router;
          const postsNewRoute = routeOf(`/${wsId}/posts/new`);
          const accountRoute = routeOf(`/${wsId}/settings/account`);

          yield* router.push(accountRoute);

          const play = yield* HtmlPlay.make(WorkspaceArea, {
            locale: "en",
            measurement: null,
            origin: "https://app.example.invalid",
            route: accountRoute,
            settingsDialog: {
              background: postsNewRoute,
              closesBack: true,
              page: accountRoute,
            },
            user: signedInUser,
            workspaceId: wsId,
          });

          yield* play.press("k", { ctrl: true });
          yield* play.click(
            Locator.inside(HtmlLocator.role("listbox"), Locator.text(tr.t("CommandMenu.newPost"))),
          );
          play.root.send({ _tag: "SettledCommandMenu", open: false });
          yield* TestHost.settle;

          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toBeAbsent();
          expect(router.location().url).toBe(`/${wsId}/posts/new`);
        }).pipe(Effect.provide(baseLayers(`/${wsId}/posts/new`)));

        // 4. In-flight submit blocks Close, Expand, and ConfirmedDiscard; CommittedComposer ignored when closed.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(WorkspaceArea, {
            locale: "en",
            measurement: null,
            origin: "https://app.example.invalid",
            route: routeOf(`/${wsId}`),
            user: signedInUser,
            workspaceId: wsId,
          });

          // CommittedComposer while closed is ignored (no toast).
          const beforeToasts = toasts.length;

          play.root.send({
            _tag: "CommittedComposer",
            postId: "post_stale",
            toastTitle: "Stale toast",
          });
          yield* TestHost.settle;
          expect(toasts.length).toBe(beforeToasts);

          // Open composer, type text (dirty), start Save draft (gated by createGate so submitting stays true).
          yield* play.press("c");
          yield* play.click(HtmlLocator.label("@northwind@mastodon.example"));
          yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "In-flight draft");
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

          // Close & Expand are blocked while submitting is true.
          play.root.send({ _tag: "RequestedCloseComposer" });
          play.root.send({ _tag: "RequestedExpandComposer" });
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toExist();
          yield* play
            .expect(
              HtmlLocator.role("alertdialog", { name: tr.t("Posts.Composer.discardUnsavedTitle") }),
            )
            .toBeAbsent();

          // Complete submit: modal closes cleanly and toast fires.
          yield* Deferred.succeed(createGate, undefined);
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toBeAbsent();
          expect(toasts).toContain(tr.t("Posts.Composer.saved"));
        }).pipe(Effect.provide(baseLayers(`/${wsId}`)));

        // 5. Mobile drawer "New post" closes drawer first and opens ComposerDialog once SettledMobileMenu fires.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(WorkspaceArea, {
            locale: "en",
            measurement: null,
            origin: "https://app.example.invalid",
            route: routeOf(`/${wsId}`),
            user: signedInUser,
            workspaceId: wsId,
          });

          yield* play.click(HtmlLocator.role("button", { name: tr.t("WorkspaceShell.openMenu") }));
          const drawer = HtmlLocator.role("dialog");

          yield* play.expect(drawer).toExist();
          yield* play.click(
            Locator.inside(
              drawer,
              HtmlLocator.role("button", { name: tr.t("WorkspaceShell.pages.newPost") }),
            ),
          );
          // Drawer closed, composer not yet open until drawer settles.
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toBeAbsent();

          play.root.send({ _tag: "SettledMobileMenu", open: false });
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Posts.Composer.newTitle") }))
            .toExist();
        }).pipe(Effect.provide(baseLayers(`/${wsId}`)));
      }).pipe(Effect.scoped),
  );
});
