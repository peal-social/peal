import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import {
  Activity,
  BookOpen,
  ExternalLink,
  Keyboard,
  LifeBuoy,
  MessageSquare,
  ScrollText,
  X,
} from "lucide";
import { AuthProvider } from "#auth/AuthProvider";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { HELP_LINKS, openSupportChat } from "#lib/support";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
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
import { Kbd } from "#ui/kbd";
import { Separator } from "#ui/separator";

const SupportIdentitySchema = Schema.Struct({
  userId: Schema.String,
  workspaceSlug: Schema.String,
  email: Schema.String,
  name: Schema.String,
  impersonatedBy: Schema.NullOr(Schema.String),
});

const OpenSupportFromHelpCommand = Command.make(
  "peal/shell/OpenSupportFromHelp",
  { args: { person: Schema.NullOr(SupportIdentitySchema) } },
  ({ person }) => Effect.sync(() => openSupportChat(person)),
);

const HelpDialogProps = Schema.Struct({
  workspace: Schema.String,
});

const HelpDialogMsg = UiSchema.TaggedEnum({
  SyncedOpen: { open: Schema.Boolean },
  Toggled: {},
  Closed: {},
  OpenedSupport: {},
  OpenedShortcuts: {},
});

const rowClass =
  "peal-motion-interactive flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-control " +
  "px-2.5 text-left text-[13px] text-ink-secondary no-underline outline-none " +
  "hover:bg-surface-overlay-control hover:text-ink-primary " +
  "focus-visible:bg-surface-overlay-control focus-visible:text-ink-primary";

/**
 * Compact Help & resources dialog triggered globally via `?`.
 * Mirrors the bottom-left Peal icon help menu and delegates keyboard
 * shortcuts (`⌘/`) directly to the right-hand floating `ShortcutSheet`.
 */
export const HelpDialog = Html.component({
  name: "HelpDialog",
  restore: false,
  props: HelpDialogProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: HelpDialogMsg,
  reads: {
    shell: {
      provider: ShellUiProvider,
      onChange: (shell) => HelpDialogMsg.SyncedOpen({ open: shell.helpMenuOpen }),
    },
    auth: { provider: AuthProvider, optional: true },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    SyncedOpen: ($, { open }) => ($.model.open === open ? $.model : $.evolve({ open })),

    Toggled: ($) => $.send(ShellUiProvider, ShellUiMessage.ToggleHelpMenu()),

    Closed: ($) => $.send(ShellUiProvider, ShellUiMessage.CloseHelpMenu()),

    OpenedSupport: ($) => {
      const user = $.reads.auth?.status === "signed-in" ? $.reads.auth.user : null;
      const person =
        user === null
          ? null
          : {
              userId: user.id,
              workspaceSlug: $.props.workspace,
              email: user.email,
              name: user.name,
              impersonatedBy: user.impersonatedBy,
            };
      return $.send(ShellUiProvider, ShellUiMessage.CloseHelpMenu()).run(
        OpenSupportFromHelpCommand.make({ person }).pipe(Command.asNoop),
      );
    },

    OpenedShortcuts: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenShortcuts()),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences(
      [
        {
          key: "?",
          whileModal: model.open,
          message: HelpDialogMsg.Toggled(),
        },
      ],
      { preventDefault: true },
    ),
  ],
  view: (h) => {
    const open = h.reads.shell.helpMenuOpen;

    const externalRow = (key: string, href: string, label: string, iconNode: typeof BookOpen) =>
      h.a
        .key(key)
        .attrs({ href, target: "_blank", rel: "noopener noreferrer" })
        .class(rowClass)
        .on("click", HelpDialogMsg.Closed())
        .children(
          icon(h, iconNode, { class: "size-3.5 shrink-0 text-ink-tertiary" }),
          h.span.class("min-w-0 flex-1 truncate").children(label),
          icon(h, ExternalLink, { class: "size-3 shrink-0 text-ink-tertiary opacity-70" }),
        );

    return Dialog(h, {
      key: "help-dialog",
      props: { open },
      onEmit: {
        RequestedOpen: () => HelpDialogMsg.Toggled(),
        RequestedClose: () => HelpDialogMsg.Closed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog, { subtle: true }),
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog, { class: "max-w-[340px] p-0" }).children(
              h.div
                .class(
                  "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-3.5 py-2.5",
                )
                .children(
                  h.div
                    .class("min-w-0")
                    .children(
                      DialogTitle(h, dialog, { class: "text-[13px] font-medium" }).children(
                        t("help.menuTitle"),
                      ),
                      DialogDescription(h, dialog, { class: "sr-only" }).children(
                        t("help.menuDescription"),
                      ),
                    ),
                  Button(h, {
                    variant: "pill-ghost",
                    size: "icon-xs",
                    onPress: HelpDialogMsg.Closed(),
                  })
                    .attr("aria-label", t("common.close"))
                    .children(icon(h, X, { class: "size-3.5" })),
                ),
              h.div.class("flex flex-col gap-0.5 p-1.5").children(
                externalRow("help-docs", HELP_LINKS.docs, t("help.docs"), BookOpen),
                h.button
                  .key("help-support")
                  .attrs({ type: "button" })
                  .class(rowClass)
                  .on("click", HelpDialogMsg.OpenedSupport())
                  .children(
                    icon(h, LifeBuoy, { class: "size-3.5 shrink-0 text-ink-tertiary" }),
                    h.span.class("min-w-0 flex-1 truncate").children(t("help.support")),
                  ),
                h.button
                  .key("help-shortcuts")
                  .attrs({ type: "button", autofocus: "" })
                  .class(rowClass)
                  .on("click", HelpDialogMsg.OpenedShortcuts())
                  .children(
                    icon(h, Keyboard, { class: "size-3.5 shrink-0 text-ink-tertiary" }),
                    h.span.class("min-w-0 flex-1 truncate").children(t("help.shortcuts")),
                    h.span
                      .attr("aria-hidden", "true")
                      .class("inline-flex shrink-0 items-center gap-0.5")
                      .children(
                        Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("⌘"),
                        Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("/"),
                      ),
                  ),
                externalRow("help-status", HELP_LINKS.status, t("help.status"), Activity),
                externalRow("help-discord", HELP_LINKS.discord, t("help.discord"), MessageSquare),
                Separator(h, { class: "my-1" }),
                externalRow(
                  "help-changelog",
                  HELP_LINKS.changelog,
                  t("help.changelog"),
                  ScrollText,
                ),
              ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
