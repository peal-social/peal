import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Terminal,
  X,
} from "lucide";
import { IntegrationLogo } from "#lib/brand-logos";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Badge } from "#ui/badge";
import { Button, buttonVariants } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
import { ToastProvider, toastSuccess } from "#ui/toast";
import {
  FEATURED_INTEGRATIONS,
  findIntegrationById,
  PEAL_AGENT_PROMPT,
  PEAL_APP_PROMPT,
  PEAL_CLI_INSTALL_CMD,
  PEAL_INTEGRATIONS,
  PEAL_SKILL_INSTALL_CMD,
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

const QuickstartTabSchema = Schema.Literals(["mcp", "skill", "cli"]);
const PromptModeSchema = Schema.Literals(["agent", "app"]);

const HomeIntegrationsProps = Schema.Struct({
  workspace: Schema.String,
});

const HomeIntegrationsModel = Schema.Struct({
  quickstartTab: QuickstartTabSchema,
  selectedMcpClientId: Schema.String,
  clientSelectOpen: Schema.Boolean,
  promptMode: PromptModeSchema,
  modalOpen: Schema.Boolean,
  selectedIntegrationId: Schema.NullOr(Schema.String),
  copiedId: Schema.NullOr(Schema.String),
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
});

/**
 * Self-contained right-column `Quickstart` panel on `HomeScreen`.
 * Unifies Step 1 (`Connect`: MCP/Skill/CLI) and Step 2 (`Prompt`: Add to agent / Build into app)
 * onto the same tabbed snippet block component, paired with Step 3 (`Explore integrations` dialog).
 */
export const HomeIntegrationsPanel = Html.component({
  name: "HomeIntegrationsPanel",
  restore: false,
  props: HomeIntegrationsProps,
  model: HomeIntegrationsModel,
  message: HomeIntegrationsMsg,
}).make({
  init: () => ({
    quickstartTab: "mcp" as const,
    selectedMcpClientId: "claude-code",
    clientSelectOpen: false,
    promptMode: "agent" as const,
    modalOpen: false,
    selectedIntegrationId: null,
    copiedId: null,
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

    const renderStepEyebrow = (step: string, label: string) =>
      h.div.class("flex items-center gap-1.5 text-xs font-medium text-ink-secondary").children(
        h.span
          .attr("aria-hidden", "true")
          .class(
            "inline-flex size-4 items-center justify-center rounded-[4px] " +
              "border-[0.5px] border-hairline text-[10px] text-ink-tertiary tabular-nums",
          )
          .children(step),
        label,
      );

    /**
     * Unified tabbed snippet block shared by Step 1 (`Connect`) and Step 2 (`Prompt`)
     * so header chrome, tab controls, copy action, and body rhythm stay identical.
     */
    const renderTabbedSnippetBlock = (options: {
      readonly step: string;
      readonly heading: string;
      readonly tabListLabel: string;
      readonly tabs: ReadonlyArray<{
        readonly key: string;
        readonly label: string;
        readonly active: boolean;
        readonly onSelect: typeof HomeIntegrationsMsg.Type;
      }>;
      readonly copyId: string;
      readonly copyText: string;
      readonly copyAriaLabel: string;
      readonly showClientSelect?: boolean | undefined;
      readonly mono?: boolean | undefined;
      readonly content: string;
      readonly hint?: string | undefined;
    }) => {
      const isCopied = model.copiedId === options.copyId;
      return h.div.class("flex flex-col gap-2").children(
        renderStepEyebrow(options.step, options.heading),
        h.div
          .class("overflow-hidden rounded-[8px] border-[0.5px] border-hairline bg-canvas")
          .children(
            h.div
              .class(
                "flex min-h-[38px] flex-wrap items-center justify-between gap-2 " +
                  "border-b-[0.5px] border-hairline px-2.5 py-1.5",
              )
              .children(
                h.div
                  .attrs({ role: "tablist", "aria-label": options.tabListLabel })
                  .class("flex items-center gap-0.5")
                  .children(
                    ...options.tabs.map((tab) =>
                      h.button
                        .key(tab.key)
                        .attrs({
                          type: "button",
                          role: "tab",
                          "aria-selected": tab.active ? "true" : "false",
                        })
                        .class(
                          tab.active
                            ? "cursor-pointer rounded-[5px] bg-surface-tab-active px-2 py-1 text-[11.5px] " +
                                "font-medium text-ink-primary shadow-pill-ring-active"
                            : "cursor-pointer rounded-[5px] px-2 py-1 text-[11.5px] text-ink-tertiary " +
                                "transition-colors duration-120 hover:text-ink-primary",
                        )
                        .on("click", tab.onSelect)
                        .children(tab.label),
                    ),
                  ),
                h.div.class("flex items-center gap-1.5").children(
                  Button(h, {
                    variant: "ghost",
                    size: "icon-xs",
                    onPress: HomeIntegrationsMsg.RequestedCopy({
                      copyId: options.copyId,
                      text: options.copyText,
                    }),
                  })
                    .attr("aria-label", options.copyAriaLabel)
                    .children(icon(h, isCopied ? Check : Copy, { class: "size-3.5" })),
                  options.showClientSelect === true && mcpClientSelect,
                ),
              ),
            h.div
              .class("flex flex-col gap-2 px-3 py-3")
              .children(
                options.mono === true
                  ? h.pre
                      .class(
                        "m-0 max-h-[116px] overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words " +
                          "font-mono text-[11.5px] leading-relaxed text-ink-primary select-all",
                      )
                      .children(h.code.children(options.content))
                  : h.p
                      .class("m-0 text-xs leading-relaxed text-ink-secondary select-all")
                      .children(options.content),
                options.hint !== undefined &&
                  h.p
                    .class("m-0 text-[11px] leading-snug text-ink-tertiary")
                    .children(options.hint),
              ),
          ),
      );
    };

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
          h.span
            .class("flex min-w-0 items-center gap-2")
            .children(
              IntegrationLogo(h, spec.id, { class: "size-3.5 shrink-0" }),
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

    const mcpClientSelect =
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
          RequestedOpen: () => HomeIntegrationsMsg.SetClientSelectOpen({ open: true }),
          RequestedClose: () => HomeIntegrationsMsg.SetClientSelectOpen({ open: false }),
          Picked: ({ value }) =>
            Schema.is(Schema.String)(value)
              ? HomeIntegrationsMsg.SelectedMcpClient({ id: value })
              : undefined,
          Settled: () => undefined,
        },
        view: (select) =>
          h.div.class("inline-flex items-center gap-1.5").children(
            IntegrationLogo(h, selectedMcpClient.id, { class: "size-3.5 shrink-0" }),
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
      });

    return h.section
      .attr("aria-label", t("home.quickstart.title"))
      .class(
        "peal-ai-card flex h-full flex-col overflow-hidden rounded-row border-[0.5px] border-subtle " +
          "bg-surface-subtle shadow-canvas",
      )
      .children(
        // Header row: Quickstart + Manage keys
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
        // Unified Steps 1, 2, 3
        h.div.class("flex flex-1 flex-col gap-3.5 p-4").children(
          renderTabbedSnippetBlock({
            step: "1",
            heading: t("home.quickstart.connectHeading"),
            tabListLabel: t("home.quickstart.connectHeading"),
            tabs: [
              {
                key: "qs-tab-mcp",
                label: t("home.quickstart.tabMcp"),
                active: model.quickstartTab === "mcp",
                onSelect: HomeIntegrationsMsg.SelectedQuickstartTab({ tab: "mcp" }),
              },
              {
                key: "qs-tab-skill",
                label: t("home.quickstart.tabSkill"),
                active: model.quickstartTab === "skill",
                onSelect: HomeIntegrationsMsg.SelectedQuickstartTab({ tab: "skill" }),
              },
              {
                key: "qs-tab-cli",
                label: t("home.quickstart.tabCli"),
                active: model.quickstartTab === "cli",
                onSelect: HomeIntegrationsMsg.SelectedQuickstartTab({ tab: "cli" }),
              },
            ],
            copyId: activeCommand.copyId,
            copyText: activeCommand.code,
            copyAriaLabel: `${t("home.integrations.copy")} ${t("home.quickstart.connectHeading")}`,
            showClientSelect: true,
            mono: true,
            content: activeCommand.code,
            hint: activeCommand.hint,
          }),
          renderTabbedSnippetBlock({
            step: "2",
            heading: t("home.quickstart.promptHeading"),
            tabListLabel: t("home.quickstart.promptHeading"),
            tabs: [
              {
                key: "prompt-mode-agent",
                label: t("home.quickstart.promptAgent"),
                active: model.promptMode === "agent",
                onSelect: HomeIntegrationsMsg.SelectedPromptMode({ mode: "agent" }),
              },
              {
                key: "prompt-mode-app",
                label: t("home.quickstart.promptApp"),
                active: model.promptMode === "app",
                onSelect: HomeIntegrationsMsg.SelectedPromptMode({ mode: "app" }),
              },
            ],
            copyId: promptCopyId,
            copyText: activePrompt,
            copyAriaLabel: `${t("home.integrations.copy")} ${t("home.quickstart.promptHeading")}`,
            mono: false,
            content: activePrompt,
          }),
          // Step 3: Explore integrations launcher
          h.div.class("mt-auto flex flex-col gap-2").children(
            renderStepEyebrow("3", t("home.quickstart.exploreHeading")),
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
                    .class("inline-flex shrink-0 items-center gap-1.5")
                    .children(
                      IntegrationLogo(h, "claude-code", { class: "size-3.5" }),
                      IntegrationLogo(h, "cursor", { class: "size-3.5" }),
                      IntegrationLogo(h, "chatgpt", { class: "size-3.5" }),
                      IntegrationLogo(h, "n8n", { class: "size-3.5" }),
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
                        selectedModalSpec !== null &&
                          IntegrationLogo(h, selectedModalSpec.id, { class: "size-4 shrink-0" }),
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
      );
  },
});
