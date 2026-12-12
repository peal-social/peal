import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Plus } from "lucide";
import { countedPlatforms } from "peal-domain-analytics/Platform";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SocialPlatform } from "peal-domain-social-accounts/Platform";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  uiBadge,
  uiButton,
  uiEmptyState,
  uiLinkButton,
  uiSearchField,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { uiStatusDot } from "peal-ui/effect/primitives/display";
import { dataColumnsClass, uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import {
  uiViewBar,
  viewBarActionClass,
  viewBarActionLabelClass,
  viewBarSearchClass,
} from "peal-ui/effect/workspace/view-bar";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { selectTextOf, writeClipboard } from "#browser/clipboard-commands.ts";
import { homeView } from "#home/home-view.ts";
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

const HomeMsg = UiSchema.TaggedEnum({
  ClickedCopy: { key: Schema.String, target: Schema.String, text: Schema.String },
  ClickedRetry: {},
  Copied: { key: Schema.String },
  CopyFailed: { target: Schema.String },
  FocusedField: { target: Schema.String },
  SelectedAgent: { agent: AgentSchema },
  ToggledOtherConfig: {},
});

const copyTextCmd = Command.make(
  "Home/CopyText",
  {
    args: Schema.Struct({ key: Schema.String, target: Schema.String, text: Schema.String }),
  },
  ({ key, target, text }) =>
    writeClipboard(text).pipe(
      Effect.map((copied) => (copied ? HomeMsg.Copied({ key }) : HomeMsg.CopyFailed({ target }))),
    ),
);

/** Selects the text of the element `target` names, to copy it by hand. */
const selectTextCmd = Command.make(
  "Home/SelectText",
  { args: Schema.Struct({ target: Schema.String }) },
  ({ target }) => selectTextOf(target),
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
    canAskAgent: Schema.Boolean,
    canCreate: Schema.Boolean,
    locale: Schema.Literals(["en", "fr"]),
    origin: Schema.optionalKey(Schema.String),
    workspaceId: Schema.String,
    /** `null` until the workspaces list has this workspace (drawn as a skeleton). */
    workspaceName: Schema.NullOr(Schema.String),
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
    ClickedCopy: ($, { key, target, text }) => $.run(copyTextCmd.make({ key, target, text })),
    ClickedRetry: ($) =>
      $.run(retryHomeRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    Copied: ($, { key }) =>
      $.evolve({ copiedKey: key }).run(
        ShowToastCommand.make({
          id: "home-copy",
          title: createTranslator($.props.locale).t("WorkspaceHome.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      ),
    // Never "Copied" when it wasn't: say so, and select the text so the person
    // can copy it by hand.
    CopyFailed: ($, { target }) =>
      $.evolve({ copiedKey: null }).run(
        ShowToastCommand.make({
          id: "home-copy",
          title: createTranslator($.props.locale).t("WorkspaceHome.copyFailed"),
          type: "error",
        }).pipe(Command.asNoop),
        selectTextCmd.make({ target }).pipe(Command.asNoop),
      ),
    FocusedField: ($, { target }) => $.run(selectTextCmd.make({ target }).pipe(Command.asNoop)),
    SelectedAgent: ($, { agent }) => $.evolve({ copiedKey: null, selectedAgent: agent }),
    ToggledOtherConfig: ($) => $.evolve({ showOtherConfig: !$.model.showOtherConfig }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;

    const connected = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () => null,
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => 0,
          onSome: (s) => Object.keys(s.accounts).length,
        }),
    });

    return homeView(h, {
      ...(AsyncResult.isFailure(h.queries.roster)
        ? {
            alert: readFailureAlert(h, readFailureOf(h.queries.roster), {
              fallbackKey: "ChannelsPage.loadFailed",
              locale: h.props.locale,
              onRetry: HomeMsg.ClickedRetry(),
              tr,
              workspaceId: ws,
            }),
          }
        : {}),
      canAskAgent: h.props.canAskAgent,
      canCreate: h.props.canCreate,
      connected,
      copiedKey: model.copiedKey,
      locale: h.props.locale,
      onCopy: (key, text, target) => HomeMsg.ClickedCopy({ key, target, text }),
      onFocusField: (target) => HomeMsg.FocusedField({ target }),
      onSelectAgent: (agent) => HomeMsg.SelectedAgent({ agent }),
      onToggleOtherConfig: HomeMsg.ToggledOtherConfig(),
      origin: h.props.origin ?? "https://app.peal.social",
      selectedAgent: model.selectedAgent,
      showOtherConfig: model.showOtherConfig,
      workspaceId: ws,
      workspaceName: h.props.workspaceName,
    });
  },
});

// ---------------------------------------------------------------------------
// PealAPI Platforms Page
// ---------------------------------------------------------------------------

const countedPlatformSet: ReadonlySet<string> = new Set(countedPlatforms);

const PlatformsSearchRef = Html.ref("Platforms/Search", "input");

const PlatformsMsg = UiSchema.TaggedEnum({
  ChangedSearch: { query: Schema.String },
  ClearedSearch: {},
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
    ClearedSearch: ($) =>
      $.evolve({ search: "" }).run(
        HtmlCommand.focus(PlatformsSearchRef, (found) => found).pipe(Command.asNoop),
      ),
    ClickedRetry: ($) =>
      $.run(retryHomeRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const href = (rest: string) => localizePath(`/${ws}${rest}`, h.props.locale);
    const failure = readFailureOf(h.queries.roster);

    return h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: [
          uiSearchField(h, {
            ariaLabel: tr.t("Platforms.search"),
            className: viewBarSearchClass(model.search.trim() !== ""),
            clearOnEscape: true,
            id: "platforms-search",
            name: "search",
            onUpdate: (query) => PlatformsMsg.ChangedSearch({ query }),
            placeholder: tr.t("Platforms.searchPlaceholder"),
            ref: PlatformsSearchRef,
            value: model.search,
          }),
        ],
        right: [
          uiLinkButton(h, {
            className: viewBarActionClass,
            href: href("/channels/new"),
            size: "xs",
            variant: "brand",
          }).children(
            icon(h, Plus, "size-3.5"),
            h.span.class(viewBarActionLabelClass).children(tr.t("WorkspaceHome.channels.connect")),
          ),
        ],
      }),
      h.p
        .class("border-b border-hairline px-4 py-2.5 text-ui leading-copy text-ink-muted")
        .children(tr.t("Platforms.description")),
      Option.match(AsyncResult.value(h.queries.roster), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? h.div.class("p-4").children(
                readFailureAlert(h, failure, {
                  fallbackKey: "Platforms.loadFailed",
                  locale: h.props.locale,
                  onRetry: PlatformsMsg.ClickedRetry(),
                  tr,
                  workspaceId: ws,
                }),
              )
            : h.div
                .attrs({ "aria-busy": "true", "data-slot": "platforms-skeleton" })
                .class("flex flex-col py-1.5")
                .children(
                  ...[0, 1, 2].map((index) =>
                    h.div
                      .key(`skeleton-${String(index)}`)
                      .class("flex h-12.5 items-center px-(--workspace-row-inset)")
                      .children(uiSkeleton(h, "h-11 w-full")),
                  ),
                ),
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

          return h.div.class(`flex min-w-0 flex-col ${dataColumnsClass}`).children(
            AsyncResult.isFailure(h.queries.roster) &&
              h.div.class("p-4 pb-0").children(
                readFailureAlert(h, failure, {
                  fallbackKey: "Platforms.loadFailed",
                  locale: h.props.locale,
                  onRetry: PlatformsMsg.ClickedRetry(),
                  tr,
                  workspaceId: ws,
                }),
              ),
            filtered.length === 0
              ? uiEmptyState(h, {
                  ...(model.search.trim() !== ""
                    ? {
                        action: uiButton(h, {
                          onPress: PlatformsMsg.ClearedSearch(),
                          variant: "ghost",
                        }).children(tr.t("Lists.clear")),
                      }
                    : {}),
                  title: tr.t("Platforms.noMatch", { query: model.search }),
                  variant: "list",
                })
              : uiDataList(h, {
                  ariaLabel: tr.t("WorkspaceShell.pages.platforms"),
                  children: filtered.map((row) => {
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
                      .attr("role", "listitem")
                      .children(
                        uiDataRow(h, {
                          density: "entity",
                          leading: platformMark(h, row.platform, "size-4 shrink-0"),
                          rowKey: row.platform,
                          semantics: "list",
                          subtitle: `${tr.t("Platforms.columns.text")}: ${textLimitLabel} · ${tr.t("Platforms.columns.media")}: ${mediaLabel}`,
                          subtitleNumeric: true,
                          title: platformLabel,
                          trailing: [
                            h.code
                              .class(
                                "hidden rounded-sm bg-surface-2 px-1.5 py-0.5 font-mono text-micro text-ink-tertiary columns-wide:inline-block",
                              )
                              .children(row.platform),
                            row.followUps !== null &&
                              h.span
                                .class("hidden columns-wide:inline-flex")
                                .children(
                                  uiBadge(
                                    h,
                                    tr.t(`Platforms.followUps.${row.followUps}`),
                                    "outline",
                                  ),
                                ),
                            row.analytics &&
                              h.span
                                .class("hidden columns-wide:inline-flex")
                                .children(uiBadge(h, tr.t("Platforms.analytics"), "outline")),
                            row.channels > 0 &&
                              h.span
                                .attr("data-slot", "data-row-status")
                                .class(
                                  "inline-flex shrink-0 items-center gap-1.5 text-ui-xs font-normal whitespace-nowrap text-ink-muted",
                                )
                                .children(
                                  uiStatusDot(h, "success", { className: "size-1.5" }),
                                  h.span.children(
                                    tr.t("ChannelsPage.catalogue.connected", {
                                      count: row.channels,
                                    }),
                                  ),
                                ),
                            uiLinkButton(h, {
                              ariaLabel: tr.t("ChannelsPage.catalogue.connect", {
                                platform: platformLabel,
                              }),
                              href: href(`/channels/new/${row.platform}`),
                              size: "2xs",
                              variant: "outline",
                            })
                              .attr("data-slot-platform-connect", row.platform)
                              .children(tr.t("Platforms.connect")),
                          ],
                        }),
                      );
                  }),
                  semantics: "list",
                }),
          );
        },
      }),
    );
  },
});
