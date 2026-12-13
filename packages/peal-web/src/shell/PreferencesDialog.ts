import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Keyboard, Moon, SlidersHorizontal, Sun, X } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { ThemeModeSchema } from "#lib/theme";
import { ShellUiMessage, ShellUiProvider, ThemeMessage, ThemeProvider } from "#shell/providers";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";

const PreferencesMsg = UiSchema.TaggedEnum({
  Closed: {},
  ThemeChosen: { theme: ThemeModeSchema },
  OpenedCustomizeSidebar: {},
  OpenedShortcuts: {},
});

/**
 * Compact device-local Preferences popup launched from the account menu or
 * Command Palette. Keeps Appearance, Sidebar layout, and Keyboard shortcuts
 * instantly accessible without cluttering Workspace Settings.
 */
export const PreferencesDialog = Html.component({
  name: "PreferencesDialog",
  restore: false,
  model: Schema.Null,
  message: PreferencesMsg,
  reads: {
    shell: ShellUiProvider,
    theme: ThemeProvider,
  },
}).make({
  init: () => null,
  update: {
    Closed: ($) => $.send(ShellUiProvider, ShellUiMessage.ClosePreferences()),

    ThemeChosen: ($, { theme }) => $.send(ThemeProvider, ThemeMessage.Set({ theme })),

    OpenedCustomizeSidebar: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenCustomizeSidebar()),

    OpenedShortcuts: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenShortcuts()),
  },
  view: (h) => {
    const open = h.reads.shell.preferencesOpen;
    const theme = h.reads.theme;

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
            "peal-motion-interactive rounded-control flex flex-1 cursor-pointer items-center gap-2 border px-3 py-2 text-left text-[13px]",
            selected
              ? "border-brand bg-brand-soft/45 text-ink-primary font-medium"
              : "border-hairline bg-surface-subtle text-ink-secondary hover:border-control hover:text-ink-primary",
          ),
        )
        .on("click", PreferencesMsg.ThemeChosen({ theme: mode }))
        .children(
          icon(h, mode === "light" ? Sun : Moon, {
            class: cn("size-3.5 shrink-0", selected ? "text-brand" : "text-ink-tertiary"),
          }),
          h.span.children(mode === "light" ? t("theme.light") : t("theme.dark")),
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
            DialogPopup(h, dialog, { class: "max-w-[440px] p-0" }).children(
              h.div
                .class(
                  "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-5 py-3.5",
                )
                .children(
                  h.div.class("min-w-0").children(
                    DialogTitle(h, dialog).children(t("nav.preferences")),
                    DialogDescription(h, dialog, {
                      class: "mt-0.5 text-xs text-ink-tertiary",
                    }).children(t("settings.preferences.description")),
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
              h.div.class("flex flex-col gap-5 px-5 py-4").children(
                // Appearance section
                h.section.class("flex flex-col gap-2").children(
                  h.div
                    .class("flex flex-col gap-0.5")
                    .children(
                      h.h3
                        .class("m-0 text-xs font-medium text-ink-secondary")
                        .children(t("settings.general.appearanceHeading")),
                      h.p
                        .class("m-0 text-[11px] text-ink-tertiary")
                        .children(t("settings.general.appearanceHint")),
                    ),
                  h.div
                    .attrs({ role: "group", "aria-label": t("settings.general.themeLabel") })
                    .class("flex items-center gap-2")
                    .children(themeOption("light"), themeOption("dark")),
                ),
                // Interface & navigation section
                h.section.class("flex flex-col gap-2").children(
                  h.h3
                    .class("m-0 text-xs font-medium text-ink-secondary")
                    .children(t("settings.preferences.interfaceHeading")),
                  h.div
                    .class(
                      "rounded-control border-hairline bg-surface-subtle divide-hairline overflow-hidden border-[0.5px] divide-y-[0.5px]",
                    )
                    .children(
                      h.div.class("flex items-center justify-between gap-3 px-3.5 py-2.5").children(
                        h.div
                          .class("min-w-0")
                          .children(
                            h.p
                              .class("m-0 text-[13px] font-medium text-ink-primary")
                              .children(t("settings.preferences.sidebarLabel")),
                            h.p
                              .class("m-0 text-[11px] text-ink-tertiary")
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
                      h.div.class("flex items-center justify-between gap-3 px-3.5 py-2.5").children(
                        h.div
                          .class("min-w-0")
                          .children(
                            h.p
                              .class("m-0 text-[13px] font-medium text-ink-primary")
                              .children(t("help.shortcuts")),
                            h.p
                              .class("m-0 text-[11px] text-ink-tertiary")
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
                ),
              ),
              DialogFooter(h, {
                class: "mt-0 justify-end border-t-[0.5px] border-hairline px-5 py-3",
              }).children(
                Button(h, {
                  variant: "pill",
                  size: "pill",
                  class: "text-ink-primary",
                  onPress: PreferencesMsg.Closed(),
                }).children(t("common.done")),
              ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
