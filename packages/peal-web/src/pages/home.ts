import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bot, PenSquare, Plus, Radio, Sparkles } from "lucide";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  uiBadge,
  uiCard,
  uiCopyButton,
  uiEmptyState,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
  uiStatusDot,
} from "peal-ui/effect/primitives";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Workspace Home Page
// ---------------------------------------------------------------------------

const HomeMsg = UiSchema.TaggedEnum({
  ClickedCopyMcp: { url: Schema.String },
  ClickedRetry: {},
  CopiedMcp: {},
});

const copyMcpUrlCmd = Command.make(
  "Home/CopyMcpUrl",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(url)).pipe(
      Effect.as(HomeMsg.CopiedMcp()),
      Effect.orElseSucceed(() => HomeMsg.CopiedMcp()),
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
    copiedMcp: Schema.Boolean,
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
  init: () => ({ copiedMcp: false }),
  update: {
    ClickedCopyMcp: ($, { url }) => $.run(copyMcpUrlCmd.make({ url })),
    ClickedRetry: ($) =>
      $.run(retryHomeRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    CopiedMcp: ($) => $.evolve({ copiedMcp: true }),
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

    const mcpUrl = `${(h.props.origin ?? "https://app.peal.social").replace(/\/+$/u, "")}/api/mcp`;

    return h.div.class("mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-6 px-6 py-8").children(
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
      // MCP endpoint setup card
      uiCard(h, "min-w-0 gap-3").children(
        h.div
          .class("flex items-center justify-between gap-2")
          .children(
            h.div
              .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
              .children(icon(h, Sparkles, "size-3.5 shrink-0 text-brand"), "MCP"),
            uiBadge(h, "OAuth", "secondary"),
          ),
        h.p
          .class("text-xs leading-relaxed text-ink-tertiary")
          .children(tr.t("WorkspaceHome.agents.description")),
        h.div.class("flex min-w-0 items-center justify-between gap-2").children(
          h.pre
            .class(
              "hairline min-w-0 flex-1 overflow-x-auto rounded-lg bg-surface-1 px-3 py-1.5 font-mono text-xs text-code-foreground",
            )
            .children(mcpUrl),
          uiCopyButton(h, {
            copied: model.copiedMcp,
            copiedLabel: tr.t("WorkspaceHome.copied"),
            label: tr.t("WorkspaceHome.copy"),
            onCopy: HomeMsg.ClickedCopyMcp({ url: mcpUrl }),
          }),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// PealAPI Platforms Page
// ---------------------------------------------------------------------------

const PlatformsMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

export const PlatformsPage = Html.component({
  message: PlatformsMsg,
  model: Schema.Struct({}),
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
  init: () => ({}),
  update: {
    ClickedRetry: ($) =>
      $.run(retryHomeRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const href = (rest: string) => localizePath(`/${ws}${rest}`, h.props.locale);
    const failure = readFailureOf(h.queries.roster);

    return h.div.class("mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-5 p-6").children(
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

          const byPlatform = new Map<string, number>();

          for (const acc of list) {
            byPlatform.set(acc.platform, (byPlatform.get(acc.platform) ?? 0) + 1);
          }

          return h.div.class("flex min-w-0 flex-col gap-3").children(
            AsyncResult.isFailure(h.queries.roster) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Platforms.loadFailed",
                locale: h.props.locale,
                onRetry: PlatformsMsg.ClickedRetry(),
                tr,
                workspaceId: ws,
              }),
            list.length === 0
              ? uiEmptyState(h, {
                  action: uiLinkButton(h, {
                    href: href("/channels/new"),
                    size: "sm",
                    variant: "brand",
                  }).children(tr.t("WorkspaceHome.channels.connect")),
                  description: tr.t("Platforms.description"),
                  title: tr.t("ChannelsPage.empty"),
                })
              : uiListFrame(
                  h,
                  ...[...byPlatform.entries()].map(([platform, count]) => {
                    const platformLabel = tr.t("ChannelsPage.platform", { platform });

                    return h.div
                      .key(platform)
                      .class("flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui")
                      .children(
                        h.span
                          .class(
                            "inline-flex min-w-0 items-center gap-2 font-medium text-foreground",
                          )
                          .children(
                            uiStatusDot(h, "success", { className: "size-1.5" }),
                            platformMark(h, platform, "size-4 shrink-0"),
                            h.span.class("truncate").children(platformLabel),
                          ),
                        h.div.class("flex shrink-0 items-center gap-2").children(
                          uiBadge(
                            h,
                            tr.t("ChannelsPage.catalogue.connected", { count }),
                            "secondary",
                          ),
                          uiLinkButton(h, {
                            href: href(`/channels/new/${platform}`),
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
