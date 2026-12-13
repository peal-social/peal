import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bell, Keyboard, Moon, Palette, Search, SlidersHorizontal, Sun, X } from "lucide";
import type { Email as NotificationEmail } from "peal-domain-notifications/Preferences/Email";
import { UserId } from "peal-domain-shared/User.id";
import { AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { ThemeModeSchema } from "#lib/theme";
import {
  PreferencesTabSchema,
  ShellUiMessage,
  ShellUiProvider,
  ThemeMessage,
  ThemeProvider,
  type PreferencesTab,
} from "#shell/providers";
import { NotificationsUI } from "#sync/domain";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { ToggleSwitchRow } from "#ui/feedback";
import { Input } from "#ui/input";
import { toastError, ToastProvider, toastSuccess } from "#ui/toast";

const NotificationCategorySchema = Schema.Literals([
  "automations",
  "socialAccountReconnect",
  "comments",
  "feedStopped",
  "postFailed",
  "postPublished",
  "postReview",
  "postUnconfirmed",
  "recyclingEnded",
  "webhookFailing",
  "weeklyDigest",
]);

const defaultEmail: NotificationEmail = {
  automations: true,
  socialAccountReconnect: true,
  comments: false,
  feedStopped: true,
  postFailed: true,
  postPublished: false,
  postReview: true,
  postUnconfirmed: true,
  recyclingEnded: true,
  webhookFailing: true,
  weeklyDigest: true,
};

const notificationItems: ReadonlyArray<{
  readonly key: keyof NotificationEmail;
  readonly labelKey: MessageKey;
}> = [
  { key: "postFailed", labelKey: "settings.notifications.postFailed" },
  { key: "postUnconfirmed", labelKey: "settings.notifications.postUnconfirmed" },
  { key: "postPublished", labelKey: "settings.notifications.postPublished" },
  { key: "postReview", labelKey: "settings.notifications.postReview" },
  { key: "socialAccountReconnect", labelKey: "settings.notifications.socialAccountReconnect" },
  { key: "comments", labelKey: "settings.notifications.comments" },
  { key: "automations", labelKey: "settings.notifications.automations" },
  { key: "feedStopped", labelKey: "settings.notifications.feedStopped" },
  { key: "recyclingEnded", labelKey: "settings.notifications.recyclingEnded" },
  { key: "webhookFailing", labelKey: "settings.notifications.webhookFailing" },
  { key: "weeklyDigest", labelKey: "settings.notifications.weeklyDigest" },
];

interface PreferencePaneSpec {
  readonly id: PreferencesTab;
  readonly labelKey: MessageKey;
  readonly descriptionKey: MessageKey;
  readonly iconNode: typeof Palette;
  readonly keywords: string;
}

const preferencePanes: ReadonlyArray<PreferencePaneSpec> = [
  {
    id: "appearance",
    labelKey: "settings.preferences.tab.appearance",
    descriptionKey: "settings.general.appearanceHint",
    iconNode: Palette,
    keywords: "appearance theme light dark mode color surface",
  },
  {
    id: "notifications",
    labelKey: "settings.preferences.tab.notifications",
    descriptionKey: "settings.notifications.description",
    iconNode: Bell,
    keywords: "notifications email alerts digest comments posts webhooks approvals",
  },
  {
    id: "interface",
    labelKey: "settings.preferences.tab.interface",
    descriptionKey: "settings.preferences.interfaceHeading",
    iconNode: SlidersHorizontal,
    keywords: "interface sidebar navigation layout customize keyboard shortcuts",
  },
];

const NotifPaneMsg = UiSchema.TaggedEnum({
  ToggledEveryPost: { nextValue: Schema.Boolean },
  ToggledEmail: { category: NotificationCategorySchema, nextValue: Schema.Boolean },
  Settled: { ok: Schema.Boolean },
});

/**
 * Lazy-mounted personal email notification preferences pane inside `PreferencesDialog`.
 * Only executes `NotificationsUI.Choices` while the user is signed in and viewing the
 * Notifications pane, keeping idle screens and other Preferences panes zero-query.
 */
const PreferencesNotificationsPane = Html.component({
  name: "PreferencesNotificationsPane",
  restore: false,
  props: Schema.Struct({ userId: UserId }),
  model: Schema.Null,
  message: NotifPaneMsg,
  queries: {
    choices: {
      query: NotificationsUI.Choices,
      args: ({ props }) => ({ key: props.userId }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {
    ToggledEveryPost: ($, { nextValue }) =>
      $.run(
        NotificationsUI.ChoosePreferences.make({
          input: { userId: $.props.userId, everyPost: nextValue },
        }).pipe(
          Command.match({
            onSuccess: () => NotifPaneMsg.Settled({ ok: true }),
            onFailure: () => NotifPaneMsg.Settled({ ok: false }),
          }),
        ),
      ),

    ToggledEmail: ($, { category, nextValue }) =>
      $.run(
        NotificationsUI.ChoosePreferences.make({
          input: { userId: $.props.userId, email: { [category]: nextValue } },
        }).pipe(
          Command.match({
            onSuccess: () => NotifPaneMsg.Settled({ ok: true }),
            onFailure: () => NotifPaneMsg.Settled({ ok: false }),
          }),
        ),
      ),

    Settled: ($, { ok }) =>
      $.send(
        ToastProvider,
        ok
          ? toastSuccess("pref-notif-saved", t("settings.saved"))
          : toastError("pref-notif-error", t("settings.error.action")),
      ),
  },
  view: (h) => {
    const choicesSnap = Option.getOrUndefined(AsyncResult.value(h.queries.choices));
    const choices =
      choicesSnap === undefined
        ? { email: defaultEmail, everyPost: false }
        : Option.getOrElse(choicesSnap.state, () => ({ email: defaultEmail, everyPost: false }));

    return h.div.class("flex flex-col gap-5").children(
      h.div
        .class(
          "rounded-control border-hairline bg-surface-subtle divide-hairline overflow-hidden border-[0.5px] divide-y-[0.5px]",
        )
        .children(
          ToggleSwitchRow(h, {
            id: "pref-notif-every-post",
            label: t("settings.notifications.everyPost"),
            checked: choices.everyPost,
            variant: "row",
            onToggle: NotifPaneMsg.ToggledEveryPost({ nextValue: !choices.everyPost }),
          }).key("pref-notif-every-post"),
        ),
      h.section.class("flex flex-col gap-2").children(
        h.h3
          .class("m-0 text-xs font-medium text-ink-secondary")
          .children(t("settings.notifications.heading")),
        h.div
          .class(
            "rounded-control border-hairline bg-surface-subtle divide-hairline overflow-hidden border-[0.5px] divide-y-[0.5px]",
          )
          .children(
            ...notificationItems.map((item) =>
              ToggleSwitchRow(h, {
                id: `pref-notif-${item.key}`,
                label: t(item.labelKey),
                checked: choices.email[item.key],
                variant: "row",
                onToggle: NotifPaneMsg.ToggledEmail({
                  category: item.key,
                  nextValue: !choices.email[item.key],
                }),
              }).key(`pref-notif-${item.key}`),
            ),
          ),
      ),
    );
  },
});

const PreferencesMsg = UiSchema.TaggedEnum({
  Closed: {},
  TabSelected: { tab: PreferencesTabSchema },
  QueryChanged: { query: Schema.String },
  ThemeChosen: { theme: ThemeModeSchema },
  OpenedCustomizeSidebar: {},
  OpenedShortcuts: {},
});

/**
 * Two-pane personal Preferences modal (`Appearance`, `Notifications`, `Interface`)
 * launched from the account menu, Bell popover, or Command Palette. Keeps all
 * personal/device preferences together so Workspace Settings stays purely administrative.
 */
export const PreferencesDialog = Html.component({
  name: "PreferencesDialog",
  restore: false,
  model: Schema.Struct({ query: Schema.String }),
  message: PreferencesMsg,
  reads: {
    shell: ShellUiProvider,
    theme: ThemeProvider,
    auth: { provider: AuthProvider, optional: true },
  },
}).make({
  init: () => ({ query: "" }),
  update: {
    Closed: ($) => $.evolve({ query: "" }).send(ShellUiProvider, ShellUiMessage.ClosePreferences()),

    TabSelected: ($, { tab }) => $.send(ShellUiProvider, ShellUiMessage.SetPreferencesTab({ tab })),

    QueryChanged: ($, { query }) => ($.model.query === query ? $.model : $.evolve({ query })),

    ThemeChosen: ($, { theme }) => $.send(ThemeProvider, ThemeMessage.Set({ theme })),

    OpenedCustomizeSidebar: ($) =>
      $.evolve({ query: "" }).send(ShellUiProvider, ShellUiMessage.OpenCustomizeSidebar()),

    OpenedShortcuts: ($) =>
      $.evolve({ query: "" }).send(ShellUiProvider, ShellUiMessage.OpenShortcuts()),
  },
  view: (h, model) => {
    const open = h.reads.shell.preferencesOpen;
    const activeTab = h.reads.shell.preferencesTab;
    const theme = h.reads.theme;
    const authUser = h.reads.auth?.status === "signed-in" ? h.reads.auth.user : null;

    const needle = model.query.trim().toLowerCase();
    const visiblePanes =
      needle === ""
        ? preferencePanes
        : preferencePanes.filter((pane) =>
            `${t(pane.labelKey)} ${t(pane.descriptionKey)} ${pane.keywords}`
              .toLowerCase()
              .includes(needle),
          );
    const activeSpec = preferencePanes.find((pane) => pane.id === activeTab) ?? preferencePanes[0]!;

    const themeOption = (mode: "light" | "dark") => {
      const selected = theme === mode;
      return h.button
        .key(`pref-theme-${mode}`)
        .attrs({
          type: "button",
          "aria-pressed": selected ? "true" : "false",
        })
        .class(
          cn(
            "peal-motion-interactive rounded-control flex flex-1 cursor-pointer items-center gap-2.5 border px-3.5 py-2.5 text-left text-[13px]",
            selected
              ? "border-brand bg-brand-soft/45 text-ink-primary font-medium"
              : "border-hairline bg-surface-subtle text-ink-secondary hover:border-control hover:text-ink-primary",
          ),
        )
        .on("click", PreferencesMsg.ThemeChosen({ theme: mode }))
        .children(
          icon(h, mode === "light" ? Sun : Moon, {
            class: cn("size-4 shrink-0", selected ? "text-brand" : "text-ink-tertiary"),
          }),
          h.span.children(mode === "light" ? t("theme.light") : t("theme.dark")),
        );
    };

    const renderActivePane = () => {
      if (activeTab === "appearance") {
        return h.section.class("flex flex-col gap-3").children(
          h.div
            .class("flex flex-col gap-0.5")
            .children(
              h.h3
                .class("m-0 text-xs font-medium text-ink-secondary")
                .children(t("settings.general.appearanceHeading")),
              h.p
                .class("m-0 text-[12px] text-ink-tertiary")
                .children(t("settings.general.appearanceHint")),
            ),
          h.div
            .attrs({ role: "group", "aria-label": t("settings.general.themeLabel") })
            .class("flex items-center gap-2.5")
            .children(themeOption("light"), themeOption("dark")),
        );
      }

      if (activeTab === "notifications") {
        if (!open || authUser === null) {
          return h.p
            .class("m-0 py-6 text-xs text-ink-tertiary")
            .children(t("settings.preferences.signInRequired"));
        }
        return PreferencesNotificationsPane(h, {
          key: `pref-notif-pane-${authUser.id}`,
          props: { userId: UserId.make(authUser.id) },
        });
      }

      return h.section.class("flex flex-col gap-2.5").children(
        h.div
          .class(
            "rounded-control border-hairline bg-surface-subtle divide-hairline overflow-hidden border-[0.5px] divide-y-[0.5px]",
          )
          .children(
            h.div.class("flex items-center justify-between gap-3 px-4 py-3").children(
              h.div
                .class("min-w-0")
                .children(
                  h.p
                    .class("m-0 text-[13px] font-medium text-ink-primary")
                    .children(t("settings.preferences.sidebarLabel")),
                  h.p
                    .class("m-0 mt-0.5 text-[12px] text-ink-tertiary")
                    .children(t("settings.preferences.sidebarHint")),
                ),
              Button(h, {
                variant: "pill",
                size: "pill",
                class: "shrink-0 text-ink-primary",
                onPress: PreferencesMsg.OpenedCustomizeSidebar(),
              }).children(
                icon(h, SlidersHorizontal, { class: "size-3 text-ink-tertiary" }),
                t("settings.preferences.customizeSidebarButton"),
              ),
            ),
            h.div.class("flex items-center justify-between gap-3 px-4 py-3").children(
              h.div
                .class("min-w-0")
                .children(
                  h.p
                    .class("m-0 text-[13px] font-medium text-ink-primary")
                    .children(t("help.shortcuts")),
                  h.p
                    .class("m-0 mt-0.5 text-[12px] text-ink-tertiary")
                    .children(t("settings.preferences.shortcutsHint")),
                ),
              Button(h, {
                variant: "pill",
                size: "pill",
                class: "shrink-0 text-ink-primary",
                onPress: PreferencesMsg.OpenedShortcuts(),
              }).children(
                icon(h, Keyboard, { class: "size-3 text-ink-tertiary" }),
                t("settings.preferences.viewShortcutsButton"),
              ),
            ),
          ),
      );
    };

    return Dialog(h, {
      key: "preferences-dialog",
      props: { open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => PreferencesMsg.Closed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog),
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog, {
              class:
                "flex h-[min(560px,84dvh)] max-h-[calc(100dvh-1.5rem)] w-full max-w-[780px] flex-col overflow-hidden p-0 sidebar:flex-row",
            }).children(
              // Left navigation rail inside the Preferences modal
              h.aside
                .class(
                  "flex shrink-0 flex-col gap-2.5 border-b-[0.5px] border-hairline bg-chrome/70 p-3 " +
                    "sidebar:w-[216px] sidebar:border-r-[0.5px] sidebar:border-b-0",
                )
                .children(
                  h.div
                    .class("flex items-center justify-between gap-2 px-1")
                    .children(
                      DialogTitle(h, dialog, { class: "text-[13px] font-medium" }).children(
                        t("nav.preferences"),
                      ),
                      DialogDescription(h, dialog, { class: "sr-only" }).children(
                        t("settings.preferences.description"),
                      ),
                    ),
                  h.div.class("relative flex items-center").children(
                    icon(h, Search, {
                      class: "pointer-events-none absolute left-2.5 size-3.5 text-ink-tertiary",
                    }),
                    Input(h, {
                      class: "h-7 pl-8 text-xs",
                      props: { value: model.query },
                      element: h.input.key("preferences-search-input").attrs({
                        type: "search",
                        placeholder: t("settings.preferences.searchPlaceholder"),
                        "aria-label": t("settings.preferences.searchPlaceholder"),
                      }),
                      onUpdate: ({ value }) => PreferencesMsg.QueryChanged({ query: value }),
                    }),
                  ),
                  h.nav
                    .attrs({ "aria-label": t("nav.preferences") })
                    .class("flex flex-row gap-1 overflow-x-auto sidebar:flex-col")
                    .children(
                      visiblePanes.length === 0
                        ? h.p
                            .class("m-0 px-2 py-3 text-xs text-ink-tertiary")
                            .children(t("settings.preferences.empty"))
                        : visiblePanes.map((pane) => {
                            const selected = pane.id === activeTab;
                            return h.button
                              .key(`pref-tab-${pane.id}`)
                              .attrs({
                                type: "button",
                                "aria-current": selected ? "page" : undefined,
                              })
                              .class(
                                cn(
                                  "peal-motion-interactive rounded-control sidebar:w-full flex h-8 shrink-0 cursor-pointer items-center gap-2 px-2.5 text-left text-[13px]",
                                  selected
                                    ? "bg-surface-active text-ink-primary font-medium"
                                    : "text-ink-secondary hover:bg-surface-active/60 hover:text-ink-primary",
                                ),
                              )
                              .on("click", PreferencesMsg.TabSelected({ tab: pane.id }))
                              .children(
                                icon(h, pane.iconNode, {
                                  class: cn(
                                    "size-3.5 shrink-0",
                                    selected ? "text-ink-primary" : "text-ink-tertiary",
                                  ),
                                }),
                                h.span.class("truncate").children(t(pane.labelKey)),
                              );
                          }),
                    ),
                ),
              // Right detail pane
              h.div.class("flex min-h-0 min-w-0 flex-1 flex-col bg-surface-overlay").children(
                h.div
                  .class(
                    "flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-hairline px-5 py-3",
                  )
                  .children(
                    h.div
                      .class("min-w-0")
                      .children(
                        h.h3
                          .class("m-0 text-sm font-medium text-ink-primary")
                          .children(t(activeSpec.labelKey)),
                        h.p
                          .class("m-0 mt-0.5 text-xs text-ink-tertiary")
                          .children(t(activeSpec.descriptionKey)),
                      ),
                    dialog
                      .close(
                        Button(h, {
                          variant: "pill-ghost",
                          size: "icon-xs",
                        }),
                      )
                      .attr("aria-label", t("common.close"))
                      .children(icon(h, X, { class: "size-3.5" })),
                  ),
                h.div
                  .class("min-h-0 flex-1 overflow-y-auto px-5 py-4")
                  .children(renderActivePane()),
              ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
