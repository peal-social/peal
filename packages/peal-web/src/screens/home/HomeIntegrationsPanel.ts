import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Package,
  Sparkles,
  Terminal,
  Workflow,
  X,
} from "lucide";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { HELP_LINKS } from "#lib/support";
import { defaultApiKeyPermissions } from "#screens/settings/ApiSettingsTab";
import { queryDenialMsg } from "#screens/settings/shared";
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
import { ToastProvider, toastError, toastSuccess } from "#ui/toast";
import {
  FEATURED_INTEGRATIONS,
  findIntegrationById,
  PEAL_CLI_INSTALL_CMD,
  PEAL_INTEGRATIONS,
  PEAL_SKILL_INSTALL_CMD,
  resolveMcpEndpoint,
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

const HomeIntegrationsProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
});

const HomeIntegrationsModel = Schema.Struct({
  modalOpen: Schema.Boolean,
  selectedIntegrationId: Schema.NullOr(Schema.String),
  copiedId: Schema.NullOr(Schema.String),
  createKeyOpen: Schema.Boolean,
  keyNameDraft: Schema.String,
  creatingKey: Schema.Boolean,
  revealedKeySecret: Schema.NullOr(Schema.Redacted(Schema.String)),
});

const HomeIntegrationsMsg = UiSchema.TaggedEnum({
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
  DetectedDenial: { tag: DenialTagSchema },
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
 * Self-contained right-column Agent & API Integrations panel on `HomeScreen`.
 * Owns its own modal, copy confirmation, and inline API-key creation state so
 * interactive flows never re-render the left-hand activity chart or queue.
 */
export const HomeIntegrationsPanel = Html.component({
  name: "HomeIntegrationsPanel",
  restore: false,
  props: HomeIntegrationsProps,
  model: HomeIntegrationsModel,
  message: HomeIntegrationsMsg,
  events: HomeIntegrationsEvents,
  queries: {
    keys: {
      query: AccessUI.Keys,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) =>
        queryDenialMsg(result, (tag) => HomeIntegrationsMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: () => ({
    modalOpen: false,
    selectedIntegrationId: null,
    copiedId: null,
    createKeyOpen: false,
    keyNameDraft: "",
    creatingKey: false,
    revealedKeySecret: null,
  }),
  update: {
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

    DetectedDenial: ($, { tag }) => $.emit(HomeIntegrationsEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const mcpUrl = resolveMcpEndpoint();
    const keysSnap = Option.getOrUndefined(AsyncResult.value(h.queries.keys));
    const activeKeyCount =
      keysSnap === undefined
        ? null
        : Object.values(Option.getOrElse(keysSnap.state, () => ({ keys: {} })).keys).filter(
            (item) => item.revokedAt === null,
          ).length;
    const selectedSpec = findIntegrationById(model.selectedIntegrationId);

    let keyStatusText = t("home.integrations.apiKeySubtitle");
    if (activeKeyCount === 1) {
      keyStatusText = t("home.integrations.apiKeyCountOne");
    } else if (activeKeyCount !== null && activeKeyCount > 1) {
      keyStatusText = t("home.integrations.apiKeyCount", { count: activeKeyCount });
    }

    const renderCopyRow = (options: {
      readonly id: string;
      readonly label: string;
      readonly value: string;
      readonly href?: string | undefined;
      readonly linkLabel?: string | undefined;
    }) => {
      const isCopied = model.copiedId === options.id;
      return h.div
        .class("flex flex-col gap-1.5 border-b-[0.5px] border-hairline px-4 py-3")
        .children(
          h.div.class("flex items-center justify-between gap-2").children(
            h.span.class("text-[11px] font-medium text-ink-tertiary").children(options.label),
            Button(h, {
              variant: "ghost",
              size: "icon-xs",
              onPress: HomeIntegrationsMsg.RequestedCopy({
                copyId: options.id,
                text: options.value,
              }),
            })
              .attr("aria-label", `${t("home.integrations.copy")} ${options.label}`)
              .children(icon(h, isCopied ? Check : Copy, { class: "size-3.5" })),
          ),
          h.code
            .class("block truncate font-mono text-[12px] leading-snug text-ink-primary select-all")
            .children(options.value),
          options.href !== undefined &&
            options.linkLabel !== undefined &&
            h.a
              .attrs({
                href: options.href,
                target: "_blank",
                rel: "noopener noreferrer",
              })
              .class(
                "mt-0.5 inline-flex w-fit items-center gap-1 text-[11px] text-ink-tertiary " +
                  "no-underline transition-colors duration-120 hover:text-ink-primary",
              )
              .children(options.linkLabel, icon(h, ExternalLink, { class: "size-3" })),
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
          h.span.class("flex min-w-0 items-center gap-2").children(
            icon(h, iconByKind[spec.iconKind], {
              class: "size-3.5 shrink-0 text-ink-secondary",
            }),
            h.span.class("truncate").children(spec.name),
          ),
          icon(h, ChevronRight, { class: "size-3 shrink-0 text-ink-tertiary" }),
        );

    const agentClients = PEAL_INTEGRATIONS.filter((item) => item.category === "agents");
    const devClients = PEAL_INTEGRATIONS.filter((item) => item.category === "developer");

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

    return h.section
      .attr("aria-label", t("home.integrations.title"))
      .class(
        "flex flex-col overflow-hidden rounded-row border-[0.5px] border-subtle " +
          "bg-surface-subtle shadow-canvas",
      )
      .children(
        // Top header row
        h.div
          .class(
            "flex flex-wrap items-start justify-between gap-3 border-b-[0.5px] border-hairline px-4 py-3.5",
          )
          .children(
            h.div
              .class("min-w-0 flex-1")
              .children(
                h.h2
                  .class("m-0 text-sm font-medium text-ink-primary")
                  .children(t("home.integrations.title")),
                h.p
                  .class("m-0 mt-0.5 text-xs text-ink-tertiary")
                  .children(t("home.integrations.subtitle")),
              ),
            Button(h, {
              variant: "default",
              size: "sm",
              onPress: HomeIntegrationsMsg.OpenedDirectory(),
            }).children(t("home.integrations.setupCta")),
          ),
        // 6-client quick grid
        h.div.class("border-b-[0.5px] border-hairline px-4 py-3.5").children(
          h.div.class("mb-2.5 flex items-center justify-between gap-2").children(
            h.span
              .class("text-[11px] font-medium text-ink-tertiary")
              .children(t("home.integrations.clientsHeading")),
            h.button
              .attrs({ type: "button" })
              .class(
                "inline-flex cursor-pointer items-center gap-0.5 text-[11px] font-medium " +
                  "text-ink-secondary transition-colors duration-120 hover:text-ink-primary",
              )
              .on("click", HomeIntegrationsMsg.OpenedDirectory())
              .children(
                t("home.integrations.allClients"),
                icon(h, ChevronRight, { class: "size-3" }),
              ),
          ),
          h.div
            .class("grid grid-cols-2 gap-1.5 tablet:grid-cols-3 desktop:grid-cols-2")
            .children(...FEATURED_INTEGRATIONS.map(renderIntegrationTile)),
        ),
        // Copyable Skill / CLI / MCP rows
        renderCopyRow({
          id: "skill",
          label: t("home.integrations.skillLabel"),
          value: PEAL_SKILL_INSTALL_CMD,
          href: `${HELP_LINKS.docs}/peal-api/mcp`,
          linkLabel: t("home.integrations.setupGuide"),
        }),
        renderCopyRow({
          id: "cli",
          label: t("home.integrations.cliLabel"),
          value: PEAL_CLI_INSTALL_CMD,
          href: `${HELP_LINKS.docs}/peal-api/cli`,
          linkLabel: t("home.integrations.openDocs"),
        }),
        renderCopyRow({
          id: "mcp",
          label: t("home.integrations.mcpLabel"),
          value: mcpUrl,
          href: `${HELP_LINKS.docs}/peal-api/mcp`,
          linkLabel: t("home.integrations.setupGuide"),
        }),
        // Inline API key section + one-time secret reveal
        h.div.class("flex flex-col gap-3 px-4 py-3.5").children(
          h.div.class("flex flex-wrap items-center justify-between gap-3").children(
            h.div
              .class("min-w-0 flex-1")
              .children(
                h.div
                  .class("flex items-center gap-1.5 text-[13px] font-medium text-ink-primary")
                  .children(
                    icon(h, KeyRound, { class: "size-3.5 text-ink-secondary" }),
                    t("home.integrations.apiKeyTitle"),
                  ),
                h.p.class("m-0 mt-0.5 truncate text-xs text-ink-tertiary").children(keyStatusText),
              ),
            h.div.class("flex items-center gap-1.5").children(
              h.a
                .attrs({ href: `/${h.props.workspace}/settings?view=api` })
                .class(buttonVariants({ variant: "ghost", size: "sm" }))
                .children(t("home.integrations.manageApi")),
              Button(h, {
                variant: "secondary",
                size: "sm",
                onPress: HomeIntegrationsMsg.OpenedCreateKey(),
              }).children(t("home.integrations.createApiKey")),
            ),
          ),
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
                        selectedSpec !== null &&
                          Button(h, {
                            variant: "ghost",
                            size: "icon-xs",
                            onPress: HomeIntegrationsMsg.ReturnedToDirectory(),
                          })
                            .attr("aria-label", t("home.integrations.backToAll"))
                            .children(icon(h, ArrowLeft, { class: "size-3.5" })),
                        DialogTitle(h, dialog, { class: "truncate text-sm" }).children(
                          selectedSpec !== null
                            ? selectedSpec.name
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
                  selectedSpec !== null
                    ? h.div.class("flex flex-col gap-4 p-5").children(
                        DialogDescription(h, dialog, {
                          class: "m-0 text-xs text-ink-secondary",
                        }).children(selectedSpec.summary),
                        h.div
                          .class("flex flex-wrap items-center gap-2")
                          .children(
                            Badge(h, { variant: "neutral" }).children(
                              selectedSpec.authKind === "oauth"
                                ? t("home.integrations.authOAuth")
                                : t("home.integrations.authApiKey"),
                            ),
                          ),
                        renderCodeBlock(
                          `modal-${selectedSpec.id}-primary`,
                          selectedSpec.snippetLabel,
                          selectedSpec.buildSnippet(),
                        ),
                        selectedSpec.secondarySnippet !== undefined &&
                          renderCodeBlock(
                            `modal-${selectedSpec.id}-secondary`,
                            selectedSpec.secondarySnippet.label,
                            selectedSpec.secondarySnippet.build(),
                          ),
                        selectedSpec.authKind === "oauth" &&
                          h.p
                            .class("m-0 text-[11px] text-ink-tertiary")
                            .children(t("home.integrations.catalogNote")),
                        h.div.class("flex items-center justify-between gap-2 pt-1").children(
                          h.a
                            .attrs({
                              href: selectedSpec.docsUrl,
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
