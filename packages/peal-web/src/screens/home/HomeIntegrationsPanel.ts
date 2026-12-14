import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Check,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  Package,
  Plus,
  Sparkles,
  Terminal,
  Workflow,
  X,
} from "lucide";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { defaultApiKeyPermissions } from "#screens/settings/ApiSettingsTab";
import { AccessUI } from "#sync/domain";
import { DenialTagSchema } from "#sync/refusals";
import { CreateApiKeyCommand } from "#sync/rest";
import { Alert } from "#ui/alert";
import { Badge } from "#ui/badge";
import { Button, buttonVariants } from "#ui/button";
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
import { Input } from "#ui/input";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
import { ToastProvider, toastError, toastSuccess } from "#ui/toast";
import {
  FEATURED_INTEGRATIONS,
  findIntegrationById,
  PEAL_AGENT_PROMPT,
  PEAL_APP_PROMPT,
  PEAL_CLI_INSTALL_CMD,
  PEAL_INTEGRATIONS,
  PEAL_SKILL_INSTALL_CMD,
  type IntegrationIconKind,
  type IntegrationSpec,
} from "./integrations.ts";

const CopyHomeTextCommand = Command.make(
  "peal/home/CopyText",
  { args: { copyId: Schema.String, text: Schema.String } },
  ({ copyId, text }) =>
    Effect.promise(async () => {
      try {
        const clipboard = globalThis.navigator?.clipboard;
        if (clipboard !== undefined) {
          await clipboard.writeText(text);
        }
      } catch {
        // Ignore clipboard rejections in headless or restricted contexts.
      }
      return copyId;
    }),
);

const InvalidateHomeKeysCommand = Command.make("peal/home/InvalidateKeys", {}, () =>
  AccessUI.Keys.invalidate(),
);

const QuickstartTabSchema = Schema.Literals(["mcp", "skill", "cli"]);
const PromptModeSchema = Schema.Literals(["agent", "app"]);

const HomeIntegrationsProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
});

const HomeIntegrationsModel = Schema.Struct({
  quickstartTab: QuickstartTabSchema,
  selectedMcpClientId: Schema.String,
  clientSelectOpen: Schema.Boolean,
  promptMode: PromptModeSchema,
  modalOpen: Schema.Boolean,
  selectedIntegrationId: Schema.NullOr(Schema.String),
  copiedId: Schema.NullOr(Schema.String),
  createKeyOpen: Schema.Boolean,
  keyNameDraft: Schema.String,
  creatingKey: Schema.Boolean,
  revealedKeySecret: Schema.NullOr(Schema.Redacted(Schema.String)),
});

const HomeIntegrationsMsg = UiSchema.TaggedEnum({
  SelectedQuickstartTab: { tab: QuickstartTabSchema },
  SetClientSelectOpen: { open: Schema.Boolean },
  SelectedMcpClient: { id: Schema.String },
  SelectedPromptMode: { mode: PromptModeSchema },
  OpenedDirectory: {},
  OpenedIntegration: { id: Schema.String },
  ReturnedToDirectory: {},
  ClosedModal: {},
  RequestedCopy: { copyId: Schema.String, text: Schema.String },
  Copied: { copyId: Schema.String },
  OpenedCreateKey: {},
  ClosedCreateKey: {},
  KeyNameChanged: { value: Schema.String },
  SubmittedCreateKey: {},
  KeyCreated: {
    secret: Schema.NullOr(Schema.Redacted(Schema.String)),
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DismissedKeySecret: {},
});

const HomeIntegrationsEvents = UiSchema.TaggedEnum({
  DenialDetected: { tag: DenialTagSchema },
});

const iconByKind: Readonly<Record<IntegrationIconKind, typeof Terminal>> = {
  terminal: Terminal,
  code: Code2,
  sparkles: Sparkles,
  bot: Bot,
  workflow: Workflow,
  package: Package,
  globe: Globe,
};

/**
 * Self-contained right-column `Quickstart` panel on `HomeScreen` (Concept E3).
 * Owns its own tab, MCP client selector, prompt switcher, directory dialog, and
 * inline API-key creation state so interactive flows never re-render the left
 * column's impressions chart or workspace metrics.
 */
export const HomeIntegrationsPanel = Html.component({
  name: "HomeIntegrationsPanel",
  restore: false,
  props: HomeIntegrationsProps,
  model: HomeIntegrationsModel,
  message: HomeIntegrationsMsg,
  events: HomeIntegrationsEvents,
}).make({
  init: () => ({
    quickstartTab: "mcp" as const,
    selectedMcpClientId: "claude-code",
    clientSelectOpen: false,
    promptMode: "agent" as const,
    modalOpen: false,
    selectedIntegrationId: null,
    copiedId: null,
    createKeyOpen: false,
    keyNameDraft: "",
    creatingKey: false,
    revealedKeySecret: null,
  }),
  update: {
    SelectedQuickstartTab: ($, { tab }) =>
      $.evolve({ quickstartTab: tab, clientSelectOpen: false }),

    SetClientSelectOpen: ($, { open }) => $.evolve({ clientSelectOpen: open }),

    SelectedMcpClient: ($, { id }) =>
      $.evolve({ selectedMcpClientId: id, clientSelectOpen: false }),

    SelectedPromptMode: ($, { mode }) => $.evolve({ promptMode: mode }),

    OpenedDirectory: ($) => $.evolve({ modalOpen: true, selectedIntegrationId: null }),

    OpenedIntegration: ($, { id }) => $.evolve({ modalOpen: true, selectedIntegrationId: id }),

    ReturnedToDirectory: ($) => $.evolve({ selectedIntegrationId: null }),

    ClosedModal: ($) => $.evolve({ modalOpen: false, selectedIntegrationId: null }),

    RequestedCopy: ($, { copyId, text }) =>
      $.run(
        CopyHomeTextCommand.make({ copyId, text }).pipe(
          Command.map((id) => HomeIntegrationsMsg.Copied({ copyId: id })),
        ),
      ),

    Copied: ($, { copyId }) =>
      $.evolve({ copiedId: copyId }).send(
        ToastProvider,
        toastSuccess(`home-copy-${copyId}`, t("home.integrations.copied")),
      ),

    OpenedCreateKey: ($) => $.evolve({ createKeyOpen: true, keyNameDraft: "" }),

    ClosedCreateKey: ($) =>
      $.model.creatingKey ? $.model : $.evolve({ createKeyOpen: false, keyNameDraft: "" }),

    KeyNameChanged: ($, { value }) => $.evolve({ keyNameDraft: value }),

    SubmittedCreateKey: ($) => {
      if ($.model.creatingKey) {
        return $.model;
      }
      const name = $.model.keyNameDraft.trim();
      if (name === "") {
        return $.send(ToastProvider, toastError("home-key-error", t("settings.keys.invalidName")));
      }
      return $.evolve({ creatingKey: true }).run(
        CreateApiKeyCommand.make({
          workspaceId: $.props.workspaceId,
          name,
          permissions: [...defaultApiKeyPermissions],
          expiresAt: null,
        }).pipe(
          Command.map((res) =>
            res._tag === "Created"
              ? HomeIntegrationsMsg.KeyCreated({ secret: res.secret, error: null, denial: null })
              : HomeIntegrationsMsg.KeyCreated({
                  secret: null,
                  error: res.message,
                  denial: res.denial,
                }),
          ),
        ),
      );
    },

    KeyCreated: ($, { secret, error, denial }) => {
      if (secret !== null) {
        return $.evolve({
          createKeyOpen: false,
          creatingKey: false,
          keyNameDraft: "",
          revealedKeySecret: secret,
        })
          .send(ToastProvider, toastSuccess("home-key-created", t("settings.keys.secretBanner")))
          .run(InvalidateHomeKeysCommand.make({}).pipe(Command.asNoop));
      }
      const base = $.evolve({ creatingKey: false });
      if (denial !== null) {
        return base.emit(HomeIntegrationsEvents.DenialDetected({ tag: denial }));
      }
      return error === null ? base : base.send(ToastProvider, toastError("home-key-error", error));
    },

    DismissedKeySecret: ($) => $.evolve({ revealedKeySecret: null }),
  },
  view: (h, model) => {
    const selectedMcpClient =
      findIntegrationById(model.selectedMcpClientId) ?? FEATURED_INTEGRATIONS[0]!;
    const selectedModalSpec = findIntegrationById(model.selectedIntegrationId);

    const activeCommand = (() => {
      if (model.quickstartTab === "skill") {
        return {
          copyId: "quickstart-skill",
          code: PEAL_SKILL_INSTALL_CMD,
          hint: t("home.quickstart.skillHint"),
        };
      }
      if (model.quickstartTab === "cli") {
        return {
          copyId: "quickstart-cli",
          code: PEAL_CLI_INSTALL_CMD,
          hint: t("home.quickstart.cliHint"),
        };
      }
      return {
        copyId: `quickstart-mcp-${selectedMcpClient.id}`,
        code: selectedMcpClient.buildSnippet(),
        hint: selectedMcpClient.quickstartHint ?? selectedMcpClient.summary,
      };
    })();

    const activePrompt = model.promptMode === "agent" ? PEAL_AGENT_PROMPT : PEAL_APP_PROMPT;
    const promptCopyId = `quickstart-prompt-${model.promptMode}`;

    const agentClients = PEAL_INTEGRATIONS.filter((item) => item.category === "agents");
    const devClients = PEAL_INTEGRATIONS.filter((item) => item.category === "developer");

    const renderIntegrationTile = (spec: IntegrationSpec) =>
      h.button
        .key(`home-client-${spec.id}`)
        .attrs({ type: "button" })
        .class(
          "flex h-9 min-w-0 cursor-pointer items-center justify-between gap-2 rounded-control " +
            "border-[0.5px] border-subtle bg-canvas px-2.5 text-left text-xs font-medium " +
            "text-ink-primary transition-colors duration-120 hover:bg-surface-active/60",
        )
        .on("click", HomeIntegrationsMsg.OpenedIntegration({ id: spec.id }))
        .children(
          h.span.class("flex min-w-0 items-center gap-2").children(
            icon(h, iconByKind[spec.iconKind], {
              class: "size-3.5 shrink-0 text-ink-secondary",
            }),
            h.span.class("truncate").children(spec.name),
          ),
          icon(h, ChevronRight, { class: "size-3 shrink-0 text-ink-tertiary" }),
        );

    const renderCodeBlock = (copyId: string, label: string, code: string) => {
      const isCopied = model.copiedId === copyId;
      return h.div.class("flex flex-col gap-1.5").children(
        h.div.class("flex items-center justify-between gap-2").children(
          h.span.class("text-[11px] font-medium text-ink-tertiary").children(label),
          Button(h, {
            variant: "ghost",
            size: "sm",
            class: "h-6 px-2 text-[11px]",
            onPress: HomeIntegrationsMsg.RequestedCopy({ copyId, text: code }),
          }).children(
            icon(h, isCopied ? Check : Copy, { class: "size-3" }),
            isCopied ? t("home.integrations.copied") : t("home.integrations.copy"),
          ),
        ),
        h.pre
          .class(
            "m-0 overflow-x-auto rounded-control border-[0.5px] border-hairline bg-canvas " +
              "p-3 font-mono text-[12px] leading-relaxed text-ink-primary select-all",
          )
          .children(h.code.children(code)),
      );
    };

    const quickstartTabs: ReadonlyArray<{
      readonly id: typeof QuickstartTabSchema.Type;
      readonly label: string;
    }> = [
      { id: "mcp", label: t("home.quickstart.tabMcp") },
      { id: "skill", label: t("home.quickstart.tabSkill") },
      { id: "cli", label: t("home.quickstart.tabCli") },
    ];

    const promptModes: ReadonlyArray<{
      readonly id: typeof PromptModeSchema.Type;
      readonly label: string;
    }> = [
      { id: "agent", label: t("home.quickstart.promptAgent") },
      { id: "app", label: t("home.quickstart.promptApp") },
    ];

    return h.section
      .attr("aria-label", t("home.quickstart.title"))
      .class(
        "flex h-full flex-col overflow-hidden rounded-row border-[0.5px] border-subtle " +
          "bg-surface-subtle shadow-canvas",
      )
      .children(
        // Header row: Quickstart + New key + Manage keys
        h.div
          .class(
            "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-4 py-3",
          )
          .children(
            h.div
              .class("flex items-center gap-2 text-[13px] font-medium text-ink-primary")
              .children(
                icon(h, Terminal, { class: "size-3.5 text-ink-secondary" }),
                h.h2
                  .class("m-0 text-[13px] font-medium text-ink-primary")
                  .children(t("home.quickstart.title")),
              ),
            h.div.class("flex items-center gap-1.5").children(
              Button(h, {
                variant: "ghost",
                size: "sm",
                class: "h-6 px-2 text-[11px]",
                onPress: HomeIntegrationsMsg.OpenedCreateKey(),
              }).children(icon(h, Plus, { class: "size-3" }), t("home.quickstart.newKey")),
              h.a
                .attrs({ href: `/${h.props.workspace}/settings?view=api` })
                .class(
                  "inline-flex h-6 items-center gap-1 rounded-control px-2 text-[11px] font-medium " +
                    "text-ink-tertiary no-underline transition-colors duration-120 " +
                    "hover:bg-surface-active/60 hover:text-ink-primary",
                )
                .children(
                  t("home.quickstart.manageKeys"),
                  icon(h, ArrowUpRight, { class: "size-3" }),
                ),
            ),
          ),
        // Card body: Step 1 (Code box) + Step 2 (Prompt) + Step 3 (Explore integrations)
        h.div.class("flex flex-1 flex-col gap-4 p-4").children(
          // Optional one-time revealed secret immediately after creating a key inline
          model.revealedKeySecret !== null &&
            Alert(h, { variant: "success" })
              .key("home-revealed-key-secret")
              .children(
                h.div.class("flex flex-col gap-2").children(
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.span.class("text-xs font-medium").children(t("settings.keys.secretBanner")),
                    Button(h, {
                      variant: "ghost",
                      size: "icon-xs",
                      onPress: HomeIntegrationsMsg.DismissedKeySecret(),
                    })
                      .attr("aria-label", t("common.close"))
                      .children(icon(h, X, { class: "size-3.5" })),
                  ),
                  h.div.class("flex items-center gap-2").children(
                    h.code
                      .class(
                        "min-w-0 flex-1 truncate rounded-control border-[0.5px] border-hairline " +
                          "bg-canvas px-2 py-1 font-mono text-[11px] text-ink-primary select-all",
                      )
                      .children(Redacted.value(model.revealedKeySecret)),
                    Button(h, {
                      variant: "secondary",
                      size: "sm",
                      onPress: HomeIntegrationsMsg.RequestedCopy({
                        copyId: "revealed-key",
                        text: Redacted.value(model.revealedKeySecret),
                      }),
                    }).children(
                      icon(h, model.copiedId === "revealed-key" ? Check : Copy, {
                        class: "size-3",
                      }),
                      t("home.integrations.copy"),
                    ),
                  ),
                ),
              ),
          // Step 1: MCP / Skill / CLI tabbed command card
          h.div
            .class("overflow-hidden rounded-[8px] border-[0.5px] border-hairline bg-canvas")
            .children(
              h.div
                .class(
                  "flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-hairline px-2.5 py-2",
                )
                .children(
                  h.div
                    .attrs({ role: "tablist", "aria-label": t("home.quickstart.title") })
                    .class("flex items-center gap-0.5")
                    .children(
                      ...quickstartTabs.map((tab) => {
                        const active = model.quickstartTab === tab.id;
                        return h.button
                          .key(`qs-tab-${tab.id}`)
                          .attrs({
                            type: "button",
                            role: "tab",
                            "aria-selected": active ? "true" : "false",
                          })
                          .class(
                            active
                              ? "cursor-pointer rounded-[5px] bg-surface-tab-active px-2 py-1 text-[11.5px] " +
                                  "font-medium text-ink-primary shadow-pill-ring-active"
                              : "cursor-pointer rounded-[5px] px-2 py-1 text-[11.5px] text-ink-tertiary " +
                                  "transition-colors duration-120 hover:text-ink-primary",
                          )
                          .on("click", HomeIntegrationsMsg.SelectedQuickstartTab({ tab: tab.id }))
                          .children(tab.label);
                      }),
                    ),
                  h.div.class("flex items-center gap-1.5").children(
                    Button(h, {
                      variant: "ghost",
                      size: "icon-xs",
                      onPress: HomeIntegrationsMsg.RequestedCopy({
                        copyId: activeCommand.copyId,
                        text: activeCommand.code,
                      }),
                    })
                      .attr("aria-label", t("home.integrations.copy"))
                      .children(
                        icon(h, model.copiedId === activeCommand.copyId ? Check : Copy, {
                          class: "size-3.5",
                        }),
                      ),
                    model.quickstartTab === "mcp" &&
                      Select(h, {
                        key: "home-mcp-client-select",
                        props: {
                          open: model.clientSelectOpen,
                          value: selectedMcpClient.id,
                          side: "bottom",
                          align: "end",
                          sideOffset: 4,
                          items: FEATURED_INTEGRATIONS.map((item) => ({
                            value: item.id,
                            label: item.name,
                          })),
                        },
                        onEmit: {
                          RequestedOpen: () =>
                            HomeIntegrationsMsg.SetClientSelectOpen({ open: true }),
                          RequestedClose: () =>
                            HomeIntegrationsMsg.SetClientSelectOpen({ open: false }),
                          Picked: ({ value }) =>
                            Schema.is(Schema.String)(value)
                              ? HomeIntegrationsMsg.SelectedMcpClient({ id: value })
                              : undefined,
                          Settled: () => undefined,
                        },
                        view: (select) =>
                          h.div.class("inline-flex").children(
                            SelectTrigger(h, select, {
                              variant: "overlay",
                              size: "xs",
                              label: t("home.quickstart.clientLabel"),
                              class: "min-w-[116px] border-[0.5px] border-hairline",
                            }),
                            select.mounted &&
                              SelectPositioner(h, select).children(
                                SelectPopup(h, select, {
                                  label: t("home.quickstart.clientLabel"),
                                }).children(
                                  ...FEATURED_INTEGRATIONS.map((item) =>
                                    SelectItem(h, select, { value: item.id, label: item.name }),
                                  ),
                                ),
                              ),
                          ),
                      }),
                  ),
                ),
              h.div
                .class("flex flex-col gap-2 px-3 py-3")
                .children(
                  h.pre
                    .class(
                      "m-0 max-h-[116px] overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words " +
                        "font-mono text-[11.5px] leading-relaxed text-ink-primary select-all",
                    )
                    .children(h.code.children(activeCommand.code)),
                  h.p
                    .class("m-0 text-[11px] leading-snug text-ink-tertiary")
                    .children(activeCommand.hint),
                ),
            ),
          // Step 2: Copyable Prompt box
          h.div.class("flex flex-col gap-2").children(
            h.div.class("flex items-center justify-between gap-2").children(
              h.div
                .class("flex items-center gap-1.5 text-xs font-medium text-ink-secondary")
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class(
                      "inline-flex size-4 items-center justify-center rounded-[4px] " +
                        "border-[0.5px] border-hairline text-[10px] text-ink-tertiary tabular-nums",
                    )
                    .children("2"),
                  t("home.quickstart.promptHeading"),
                ),
              Button(h, {
                variant: "secondary",
                size: "sm",
                class: "h-6 px-2.5 text-[11.5px]",
                onPress: HomeIntegrationsMsg.RequestedCopy({
                  copyId: promptCopyId,
                  text: activePrompt,
                }),
              }).children(
                icon(h, model.copiedId === promptCopyId ? Check : Copy, { class: "size-3" }),
                model.copiedId === promptCopyId
                  ? t("home.integrations.copied")
                  : t("home.integrations.copy"),
              ),
            ),
            h.div
              .class("overflow-hidden rounded-[8px] border-[0.5px] border-hairline bg-canvas")
              .children(
                h.div
                  .class("flex items-center gap-1 border-b-[0.5px] border-hairline px-2.5 py-1.5")
                  .children(
                    ...promptModes.map((mode) => {
                      const active = model.promptMode === mode.id;
                      return h.button
                        .key(`prompt-mode-${mode.id}`)
                        .attrs({
                          type: "button",
                          "aria-pressed": active ? "true" : "false",
                        })
                        .class(
                          active
                            ? "cursor-pointer rounded-[5px] bg-surface-tab-active px-2 py-0.5 text-[11px] " +
                                "font-medium text-ink-primary"
                            : "cursor-pointer rounded-[5px] px-2 py-0.5 text-[11px] text-ink-tertiary " +
                                "transition-colors duration-120 hover:text-ink-primary",
                        )
                        .on("click", HomeIntegrationsMsg.SelectedPromptMode({ mode: mode.id }))
                        .children(mode.label);
                    }),
                  ),
                h.p
                  .class("m-0 px-3 py-2.5 text-xs leading-relaxed text-ink-secondary select-all")
                  .children(activePrompt),
              ),
          ),
          // Step 3: Explore integrations launcher
          h.div.class("mt-auto flex flex-col gap-2").children(
            h.div
              .class("flex items-center gap-1.5 text-xs font-medium text-ink-secondary")
              .children(
                h.span
                  .attr("aria-hidden", "true")
                  .class(
                    "inline-flex size-4 items-center justify-center rounded-[4px] " +
                      "border-[0.5px] border-hairline text-[10px] text-ink-tertiary tabular-nums",
                  )
                  .children("3"),
                t("home.quickstart.exploreHeading"),
              ),
            h.button
              .attrs({ type: "button" })
              .class(
                "flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] " +
                  "border-[0.5px] border-hairline bg-canvas px-3 text-left text-xs font-medium " +
                  "text-ink-primary transition-colors duration-120 hover:bg-surface-active/60",
              )
              .on("click", HomeIntegrationsMsg.OpenedDirectory())
              .children(
                h.span.class("flex min-w-0 items-center gap-2").children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class("inline-flex shrink-0 items-center gap-1.5 text-ink-secondary")
                    .children(
                      icon(h, Terminal, { class: "size-3.5" }),
                      icon(h, Code2, { class: "size-3.5" }),
                      icon(h, Sparkles, { class: "size-3.5" }),
                      icon(h, Bot, { class: "size-3.5" }),
                    ),
                  h.span
                    .class("truncate")
                    .children(t("home.quickstart.exploreCta", { count: PEAL_INTEGRATIONS.length })),
                ),
                icon(h, ArrowUpRight, { class: "size-3.5 shrink-0 text-ink-tertiary" }),
              ),
          ),
        ),
        // Integrations directory & per-client setup modal
        Dialog(h, {
          key: "home-integrations-dialog",
          props: { open: model.modalOpen },
          onEmit: {
            RequestedOpen: () => undefined,
            RequestedClose: () => HomeIntegrationsMsg.ClosedModal(),
            Settled: () => undefined,
          },
          view: (dialog) =>
            DialogPortal(h, dialog)?.children(
              DialogBackdrop(h, dialog),
              DialogViewport(h, dialog).children(
                DialogPopup(h, dialog, { class: "max-w-[580px] p-0" }).children(
                  h.div
                    .class(
                      "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-5 py-3.5",
                    )
                    .children(
                      h.div.class("flex min-w-0 items-center gap-2").children(
                        selectedModalSpec !== null &&
                          Button(h, {
                            variant: "ghost",
                            size: "icon-xs",
                            onPress: HomeIntegrationsMsg.ReturnedToDirectory(),
                          })
                            .attr("aria-label", t("home.integrations.backToAll"))
                            .children(icon(h, ArrowLeft, { class: "size-3.5" })),
                        DialogTitle(h, dialog, { class: "truncate text-sm" }).children(
                          selectedModalSpec !== null
                            ? selectedModalSpec.name
                            : t("home.integrations.modalTitle"),
                        ),
                      ),
                      Button(h, {
                        variant: "ghost",
                        size: "icon-xs",
                        onPress: HomeIntegrationsMsg.ClosedModal(),
                      })
                        .attr("aria-label", t("common.close"))
                        .children(icon(h, X, { class: "size-3.5" })),
                    ),
                  selectedModalSpec !== null
                    ? h.div.class("flex flex-col gap-4 p-5").children(
                        DialogDescription(h, dialog, {
                          class: "m-0 text-xs text-ink-secondary",
                        }).children(selectedModalSpec.summary),
                        h.div
                          .class("flex flex-wrap items-center gap-2")
                          .children(
                            Badge(h, { variant: "neutral" }).children(
                              selectedModalSpec.authKind === "oauth"
                                ? t("home.integrations.authOAuth")
                                : t("home.integrations.authApiKey"),
                            ),
                          ),
                        renderCodeBlock(
                          `modal-${selectedModalSpec.id}-primary`,
                          selectedModalSpec.snippetLabel,
                          selectedModalSpec.buildSnippet(),
                        ),
                        selectedModalSpec.secondarySnippet !== undefined &&
                          renderCodeBlock(
                            `modal-${selectedModalSpec.id}-secondary`,
                            selectedModalSpec.secondarySnippet.label,
                            selectedModalSpec.secondarySnippet.build(),
                          ),
                        selectedModalSpec.authKind === "oauth" &&
                          h.p
                            .class("m-0 text-[11px] text-ink-tertiary")
                            .children(t("home.integrations.catalogNote")),
                        h.div.class("flex items-center justify-between gap-2 pt-1").children(
                          h.a
                            .attrs({
                              href: selectedModalSpec.docsUrl,
                              target: "_blank",
                              rel: "noopener noreferrer",
                            })
                            .class(buttonVariants({ variant: "ghost", size: "sm" }))
                            .children(
                              t("home.integrations.openDocs"),
                              icon(h, ExternalLink, { class: "size-3" }),
                            ),
                          Button(h, {
                            variant: "secondary",
                            size: "sm",
                            onPress: HomeIntegrationsMsg.ClosedModal(),
                          }).children(t("common.done")),
                        ),
                      )
                    : h.div.class("flex max-h-[70dvh] flex-col gap-4 overflow-y-auto p-5").children(
                        DialogDescription(h, dialog, {
                          class: "m-0 text-xs text-ink-tertiary",
                        }).children(t("home.integrations.modalDescription")),
                        h.div
                          .class("flex flex-col gap-2")
                          .children(
                            h.span
                              .class("text-[11px] font-medium text-ink-tertiary")
                              .children(t("home.integrations.category.agents")),
                            h.div
                              .class("grid grid-cols-1 gap-1.5 tablet:grid-cols-2")
                              .children(...agentClients.map(renderIntegrationTile)),
                          ),
                        h.div
                          .class("flex flex-col gap-2")
                          .children(
                            h.span
                              .class("text-[11px] font-medium text-ink-tertiary")
                              .children(t("home.integrations.category.developer")),
                            h.div
                              .class("grid grid-cols-1 gap-1.5 tablet:grid-cols-2")
                              .children(...devClients.map(renderIntegrationTile)),
                          ),
                      ),
                ),
              ),
            ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
        }),
        // Create API key dialog
        Dialog(h, {
          key: "home-create-key-dialog",
          props: { open: model.createKeyOpen },
          onEmit: {
            RequestedOpen: () => undefined,
            RequestedClose: () => HomeIntegrationsMsg.ClosedCreateKey(),
            Settled: () => undefined,
          },
          view: (dialog) =>
            DialogPortal(h, dialog)?.children(
              DialogBackdrop(h, dialog),
              DialogViewport(h, dialog).children(
                DialogPopup(h, dialog, { class: "max-w-[440px]" }).children(
                  DialogTitle(h, dialog).children(t("home.integrations.createApiKey")),
                  DialogDescription(h, dialog).children(t("home.integrations.apiKeySubtitle")),
                  h.form
                    .attrs({ novalidate: "" })
                    .class("mt-4 flex flex-col gap-3")
                    .on("submit", HomeIntegrationsMsg.SubmittedCreateKey(), {
                      preventDefault: true,
                    })
                    .children(
                      h.div.class("flex flex-col gap-1.5").children(
                        h.label
                          .attrs({ for: "home-key-name" })
                          .class("text-xs font-medium text-ink-secondary")
                          .children(t("settings.keys.nameLabel")),
                        Input(h, {
                          element: dialog.initialFocus(
                            h.input.attrs({
                              id: "home-key-name",
                              type: "text",
                              placeholder: t("settings.keys.namePlaceholder"),
                            }),
                          ),
                          props: {
                            value: model.keyNameDraft,
                            disabled: model.creatingKey,
                          },
                          onUpdate: ({ value }) => HomeIntegrationsMsg.KeyNameChanged({ value }),
                        }),
                      ),
                      DialogFooter(h).children(
                        Button(h, {
                          variant: "ghost",
                          size: "sm",
                          props: { disabled: model.creatingKey },
                          onPress: HomeIntegrationsMsg.ClosedCreateKey(),
                        }).children(t("common.cancel")),
                        Button(h, {
                          variant: "default",
                          size: "sm",
                          loading: model.creatingKey,
                          props: { type: "submit", disabled: model.creatingKey },
                        }).children(t("settings.keys.createButton")),
                      ),
                    ),
                ),
              ),
            ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
        }),
      );
  },
});
