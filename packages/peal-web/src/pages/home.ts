import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bot, PenSquare, Plus, Radio, Search, Sparkles } from "lucide";
import { countedPlatforms } from "peal-domain-analytics/Platform";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SocialPlatform } from "peal-domain-social-accounts/Platform";
import { platformMark } from "peal-ui/effect/brand-mark";
import { emptySearchIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import {
  uiBadge,
  uiButton,
  uiCard,
  uiCopyButton,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
  uiStatusDot,
} from "peal-ui/effect/primitives";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { agents, endpointOf, genericSetupOf, setupOf } from "#home/agents.ts";
import { createTranslator } from "#i18n/translator.ts";
import { platformRowsOf, rowMatches } from "#platforms/rows.ts";
import { localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Workspace Home Page
// ---------------------------------------------------------------------------

const AgentSchema = Schema.Literals([
  "claude",
  "claudeCode",
  "chatgpt",
  "cursor",
  "vsCode",
  "geminiCli",
  "windsurf",
]);

const promptKeys = ["schedule", "results", "comments"] as const;

const HomeMsg = UiSchema.TaggedEnum({
  ClickedCopy: { key: Schema.String, text: Schema.String },
  ClickedRetry: {},
  Copied: { key: Schema.String },
  SelectedAgent: { agent: AgentSchema },
  ToggledOtherConfig: {},
});

const copyTextCmd = Command.make(
  "Home/CopyText",
  { args: Schema.Struct({ key: Schema.String, text: Schema.String }) },
  ({ key, text }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
      Effect.as(HomeMsg.Copied({ key })),
      Effect.orElseSucceed(() => HomeMsg.Copied({ key })),
    ),
);

const retryHomeRosterCmd = Command.make(
  "Home/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const WorkspaceHomePage = Html.component({
  message: HomeMsg,
  model: Schema.Struct({
    copiedKey: Schema.NullOr(Schema.String),
    selectedAgent: AgentSchema,
    showOtherConfig: Schema.Boolean,
  }),
  name: "WorkspaceHomePage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    origin: Schema.optionalKey(Schema.String),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({ copiedKey: null, selectedAgent: "claude" as const, showOtherConfig: false }),
  update: {
    ClickedCopy: ($, { key, text }) => $.run(copyTextCmd.make({ key, text })),
    ClickedRetry: ($) =>
      $.run(retryHomeRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    Copied: ($, { key }) => $.evolve({ copiedKey: key }),
    SelectedAgent: ($, { agent }) => $.evolve({ copiedKey: null, selectedAgent: agent }),
    ToggledOtherConfig: ($) => $.evolve({ showOtherConfig: !$.model.showOtherConfig }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const href = (rest: string) => localizePath(`/${ws}${rest}`, h.props.locale);
    const rosterFailure = readFailureOf(h.queries.roster);

    const accounts = Option.map(AsyncResult.value(h.queries.roster), (snapshot) =>
      Option.match(snapshot.state, {
        onNone: () => [],
        onSome: (s) => Object.values(s.accounts),
      }),
    );

    const mcpUrl = endpointOf(h.props.origin ?? "https://app.peal.social");
    const agentSetup = setupOf(model.selectedAgent, mcpUrl);
    const agentName = tr.t(`WorkspaceHome.agents.list.${model.selectedAgent}.name`);
    const agentHow = tr.t(`WorkspaceHome.agents.list.${model.selectedAgent}.how`);
    const genericConfig = genericSetupOf(mcpUrl);
    const agentCopyKey = `agent:${model.selectedAgent}`;

    return h.div
      .class("mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8")
      .children(
        AsyncResult.isFailure(h.queries.roster) &&
          readFailureAlert(h, rosterFailure, {
            fallbackKey: "ChannelsPage.loadFailed",
            locale: h.props.locale,
            onRetry: HomeMsg.ClickedRetry(),
            tr,
            workspaceId: ws,
          }),
        // Quickstart cards
        h.div.class("grid min-w-0 gap-3.5 sm:grid-cols-3").children(
          uiCard(
            h,
            "min-w-0 justify-between gap-3 transition-colors duration-150 hover:bg-surface-2/75",
          ).children(
            h.div.class("flex min-w-0 flex-col gap-1.5").children(
              h.h2
                .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
                .children(
                  icon(h, Radio, "size-3.5 shrink-0 text-brand"),
                  Option.isSome(accounts) && accounts.value.length === 0
                    ? tr.t("WorkspaceHome.channels.title")
                    : tr.t("WorkspaceShell.pages.channels"),
                ),
              h.p.class("text-xs tabular-nums text-ink-tertiary").children(
                Option.match(accounts, {
                  onNone: () => tr.t("WorkspaceHome.channels.title"),
                  onSome: (list) =>
                    tr.t("ChannelsPage.catalogue.connected", {
                      count: list.length,
                    }),
                }),
              ),
            ),
            h.div.class("pt-1").children(
              uiLinkButton(h, {
                href: href("/channels/new"),
                size: "sm",
                variant: "outline",
              }).children(tr.t("WorkspaceHome.channels.connect")),
            ),
          ),
          uiCard(
            h,
            "min-w-0 justify-between gap-3 transition-colors duration-150 hover:bg-surface-2/75",
          ).children(
            h.div
              .class("flex min-w-0 flex-col gap-1.5")
              .children(
                h.div
                  .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
                  .children(
                    icon(h, PenSquare, "size-3.5 shrink-0 text-brand"),
                    tr.t("WorkspaceShell.pages.newPost"),
                  ),
                h.p.class("text-xs text-ink-tertiary").children(tr.t("WorkspaceHome.subtitle")),
              ),
            h.div.class("pt-1").children(
              uiLinkButton(h, {
                href: href("/posts/new"),
                size: "sm",
                variant: "brand",
              }).children(tr.t("WorkspaceShell.pages.newPost")),
            ),
          ),
          uiCard(
            h,
            "min-w-0 justify-between gap-3 transition-colors duration-150 hover:bg-surface-2/75",
          ).children(
            h.div
              .class("flex min-w-0 flex-col gap-1.5")
              .children(
                h.div
                  .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
                  .children(
                    icon(h, Bot, "size-3.5 shrink-0 text-brand"),
                    tr.t("WorkspaceShell.pages.agent"),
                  ),
                h.p.class("text-xs text-ink-tertiary").children(tr.t("Agent.welcomeLine")),
              ),
            h.div.class("pt-1").children(
              uiLinkButton(h, {
                href: href("/agent"),
                size: "sm",
                variant: "outline",
              }).children(tr.t("Agent.newChat")),
            ),
          ),
        ),
        // MCP assistant setup card
        uiCard(h, "min-w-0 gap-4").children(
          h.div
            .class("flex items-center justify-between gap-2")
            .children(
              h.div
                .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
                .children(
                  icon(h, Sparkles, "size-3.5 shrink-0 text-brand"),
                  tr.t("WorkspaceHome.quickstart.agent.connect"),
                ),
              uiBadge(h, "MCP · OAuth", "secondary"),
            ),
          h.p
            .class("text-xs leading-relaxed text-ink-tertiary")
            .children(tr.t("WorkspaceHome.agents.description")),
          // Assistant selector pills
          h.div
            .class("flex flex-wrap gap-1.5")
            .attrs({ "aria-label": tr.t("WorkspaceHome.quickstart.agent.which"), role: "group" })
            .children(
              ...agents.map((agent) =>
                uiButton(h, {
                  onPress: HomeMsg.SelectedAgent({ agent }),
                  size: "xs",
                  variant: model.selectedAgent === agent ? "brand" : "outline",
                })
                  .key(agent)
                  .children(tr.t(`WorkspaceHome.agents.list.${agent}.name`)),
              ),
            ),
          // Selected assistant instruction & copyable snippet
          h.div.class("flex flex-col gap-2").children(
            h.p.class("text-xs text-ink-secondary").children(agentHow),
            h.div
              .class("flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between")
              .children(
                h.pre
                  .class(
                    "hairline min-w-0 flex-1 overflow-x-auto rounded-lg bg-surface-1 px-3 py-1.5 font-mono text-xs text-code-foreground",
                  )
                  .children(agentSetup.text),
                uiCopyButton(h, {
                  copied: model.copiedKey === agentCopyKey,
                  copiedLabel: tr.t("WorkspaceHome.copied"),
                  label: tr.t("WorkspaceHome.agents.copy", { agent: agentName }),
                  onCopy: HomeMsg.ClickedCopy({ key: agentCopyKey, text: agentSetup.text }),
                }),
              ),
            h.p
              .class("text-xs text-ink-tertiary")
              .children(tr.t("WorkspaceHome.quickstart.agent.signIn")),
          ),
          // Other MCP clients expandable generic configuration
          h.div.class("border-t border-border/60 pt-3").children(
            uiButton(h, {
              onPress: HomeMsg.ToggledOtherConfig(),
              size: "xs",
              variant: "ghost",
            }).children(tr.t("WorkspaceHome.quickstart.agent.other")),
            model.showOtherConfig &&
              h.div
                .class(
                  "mt-2 flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between",
                )
                .children(
                  h.pre
                    .class(
                      "hairline min-w-0 flex-1 overflow-x-auto rounded-lg bg-surface-1 px-3 py-2 font-mono text-xs text-code-foreground",
                    )
                    .children(genericConfig),
                  uiCopyButton(h, {
                    copied: model.copiedKey === "generic",
                    copiedLabel: tr.t("WorkspaceHome.copied"),
                    label: tr.t("WorkspaceHome.copy"),
                    onCopy: HomeMsg.ClickedCopy({ key: "generic", text: genericConfig }),
                  }),
                ),
          ),
          // Try-it sample prompts
          h.div.class("flex flex-col gap-2 border-t border-border/60 pt-3").children(
            h.span
              .class("text-xs font-medium text-ink-secondary")
              .children(tr.t("WorkspaceHome.quickstart.agent.try")),
            h.div.class("grid gap-2 sm:grid-cols-3").children(
              ...promptKeys.map((promptKey) => {
                const promptText = tr.t(`WorkspaceHome.quickstart.agent.prompts.${promptKey}.text`);
                const copyKey = `prompt:${promptKey}`;

                return h.div
                  .key(promptKey)
                  .class(
                    "hairline flex flex-col justify-between gap-2 rounded-lg bg-surface-1 p-2.5",
                  )
                  .children(
                    h.div
                      .class("flex flex-col gap-1")
                      .children(
                        h.span
                          .class("text-xs font-medium text-foreground")
                          .children(
                            tr.t(`WorkspaceHome.quickstart.agent.prompts.${promptKey}.label`),
                          ),
                        h.p.class("text-xs leading-relaxed text-ink-tertiary").children(promptText),
                      ),
                    h.div.class("flex justify-end").children(
                      uiCopyButton(h, {
                        copied: model.copiedKey === copyKey,
                        copiedLabel: tr.t("WorkspaceHome.copied"),
                        label: tr.t("WorkspaceHome.copy"),
                        onCopy: HomeMsg.ClickedCopy({ key: copyKey, text: promptText }),
                      }),
                    ),
                  );
              }),
            ),
          ),
        ),
      );
  },
});

// ---------------------------------------------------------------------------
// PealAPI Platforms Page
// ---------------------------------------------------------------------------

const countedPlatformSet: ReadonlySet<string> = new Set(countedPlatforms);

const PlatformsMsg = UiSchema.TaggedEnum({
  ChangedSearch: { query: Schema.String },
  ClickedRetry: {},
});

export const PlatformsPage = Html.component({
  message: PlatformsMsg,
  model: Schema.Struct({
    search: Schema.String,
  }),
  name: "PlatformsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({ search: "" }),
  update: {
    ChangedSearch: ($, { query }) => $.evolve({ search: query }),
    ClickedRetry: ($) =>
      $.run(retryHomeRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const href = (rest: string) => localizePath(`/${ws}${rest}`, h.props.locale);
    const failure = readFailureOf(h.queries.roster);

    return h.div.class("mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-5 p-4 sm:p-6").children(
      h.div.class("flex flex-wrap items-center justify-between gap-3").children(
        h.p
          .class("min-w-0 flex-1 text-xs leading-relaxed text-ink-tertiary")
          .children(tr.t("Platforms.description")),
        uiLinkButton(h, {
          href: href("/channels/new"),
          size: "xs",
          variant: "brand",
        }).children(icon(h, Plus, "size-3.5"), tr.t("WorkspaceHome.channels.connect")),
      ),
      h.div.class("relative flex items-center").children(
        icon(h, Search, "pointer-events-none absolute left-3 size-3.5 text-ink-tertiary"),
        uiInput(h, {
          ariaLabel: tr.t("Platforms.search"),
          className: "pl-8",
          id: "platforms-search",
          name: "search",
          onUpdate: (query) => PlatformsMsg.ChangedSearch({ query }),
          placeholder: tr.t("Platforms.searchPlaceholder"),
          type: "search",
          value: model.search,
        }),
      ),
      Option.match(AsyncResult.value(h.queries.roster), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? readFailureAlert(h, failure, {
                fallbackKey: "Platforms.loadFailed",
                locale: h.props.locale,
                onRetry: PlatformsMsg.ClickedRetry(),
                tr,
                workspaceId: ws,
              })
            : h.div
                .class("flex flex-col gap-2")
                .children(uiSkeleton(h, "h-12 w-full"), uiSkeleton(h, "h-12 w-full")),
        onSome: (snapshot) => {
          const list = Option.match(snapshot.state, {
            onNone: () => [],
            onSome: (s) => Object.values(s.accounts),
          });

          const rows = platformRowsOf(SocialPlatform.literals, list, countedPlatformSet);
          const filtered = rows.filter((row) => {
            const name = tr.t("ChannelsPage.platform", { platform: row.platform });
            const capabilities: string[] = [];

            if (row.followUps !== null) {
              capabilities.push(tr.t(`Platforms.followUps.${row.followUps}`));
            }

            if (row.analytics) {
              capabilities.push(tr.t("Platforms.analytics"));
            }

            if (row.unpublish === true) {
              capabilities.push(tr.t("Platforms.unpublish"));
            }

            return rowMatches(row, model.search, { capabilities, name });
          });

          return h.div.class("flex min-w-0 flex-col gap-3").children(
            AsyncResult.isFailure(h.queries.roster) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Platforms.loadFailed",
                locale: h.props.locale,
                onRetry: PlatformsMsg.ClickedRetry(),
                tr,
                workspaceId: ws,
              }),
            filtered.length === 0
              ? uiEmptyState(h, {
                  description: tr.t("Platforms.noMatch", { query: model.search }),
                  illustration: emptySearchIllustration(h),
                  title: tr.t("Platforms.title"),
                })
              : uiListFrame(
                  h,
                  ...filtered.map((row) => {
                    const platformLabel = tr.t("ChannelsPage.platform", {
                      platform: row.platform,
                    });
                    const textLimitLabel =
                      row.textLimit === null
                        ? tr.t("Platforms.noLimit")
                        : tr.t("Platforms.textLimit", {
                            maximum: row.textLimit.maximum,
                            unit: row.textLimit.unit,
                          });
                    const mediaLabel =
                      row.maxMedia === null
                        ? tr.t("Platforms.noLimit")
                        : tr.t("Platforms.media", { count: row.maxMedia });

                    return h.div
                      .key(row.platform)
                      .class("flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui")
                      .children(
                        h.div
                          .class("flex min-w-0 flex-col gap-1")
                          .children(
                            h.span
                              .class(
                                "inline-flex min-w-0 items-center gap-2 font-medium text-foreground",
                              )
                              .children(
                                row.channels > 0 &&
                                  uiStatusDot(h, "success", { className: "size-1.5" }),
                                platformMark(h, row.platform, "size-4 shrink-0"),
                                h.span.class("truncate").children(platformLabel),
                                h.code
                                  .class(
                                    "rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-tertiary",
                                  )
                                  .children(row.platform),
                              ),
                            h.div
                              .class(
                                "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-tertiary",
                              )
                              .children(
                                h.span.children(
                                  `${tr.t("Platforms.columns.text")}: ${textLimitLabel}`,
                                ),
                                h.span.children(
                                  `${tr.t("Platforms.columns.media")}: ${mediaLabel}`,
                                ),
                              ),
                          ),
                        h.div.class("flex shrink-0 flex-wrap items-center gap-2").children(
                          row.followUps !== null &&
                            uiBadge(h, tr.t(`Platforms.followUps.${row.followUps}`), "outline"),
                          row.analytics && uiBadge(h, tr.t("Platforms.analytics"), "outline"),
                          row.channels > 0 &&
                            uiBadge(
                              h,
                              tr.t("ChannelsPage.catalogue.connected", { count: row.channels }),
                              "secondary",
                            ),
                          uiLinkButton(h, {
                            href: href(`/channels/new/${row.platform}`),
                            size: "xs",
                            variant: "outline",
                          }).children(
                            tr.t("ChannelsPage.catalogue.connect", { platform: platformLabel }),
                          ),
                        ),
                      );
                  }),
                ),
          );
        },
      }),
    );
  },
});
