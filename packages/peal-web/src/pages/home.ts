import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bot, PenSquare, Radio, Sparkles } from "lucide";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  uiBadge,
  uiCard,
  uiCopyButton,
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

    const accounts = Option.map(AsyncResult.value(h.queries.roster), (snapshot) =>
      Option.match(snapshot.state, {
        onNone: () => [],
        onSome: (s) => Object.values(s.accounts),
      }),
    );

    const mcpUrl = `${(h.props.origin ?? "https://app.peal.social").replace(/\/+$/u, "")}/api/mcp`;

    return h.div.class("mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-8").children(
      // Quickstart cards
      h.div.class("grid gap-3.5 sm:grid-cols-3").children(
        uiCard(
          h,
          "justify-between gap-3 border-border bg-surface-2/60 p-4 shadow-card transition-colors hover:border-hairline-strong",
        ).children(
          h.div.class("flex flex-col gap-1.5").children(
            h.h2
              .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
              .children(
                icon(h, Radio, "size-3.5 text-brand"),
                Option.isSome(accounts) && accounts.value.length === 0
                  ? tr.t("WorkspaceHome.channels.title")
                  : tr.t("WorkspaceShell.pages.channels"),
              ),
            h.p.class("text-xs tabular-nums text-muted-foreground").children(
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
          "justify-between gap-3 border-border bg-surface-2/60 p-4 shadow-card transition-colors hover:border-hairline-strong",
        ).children(
          h.div
            .class("flex flex-col gap-1.5")
            .children(
              h.div
                .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
                .children(
                  icon(h, PenSquare, "size-3.5 text-brand"),
                  tr.t("WorkspaceShell.pages.newPost"),
                ),
              h.p.class("text-xs text-muted-foreground").children(tr.t("WorkspaceHome.subtitle")),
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
          "justify-between gap-3 border-border bg-surface-2/60 p-4 shadow-card transition-colors hover:border-hairline-strong",
        ).children(
          h.div
            .class("flex flex-col gap-1.5")
            .children(
              h.div
                .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
                .children(icon(h, Bot, "size-3.5 text-brand"), tr.t("WorkspaceShell.pages.agent")),
              h.p.class("text-xs text-muted-foreground").children(tr.t("Agent.welcomeLine")),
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
      uiCard(h, "gap-3 border-border bg-surface-2/60 p-4 shadow-card").children(
        h.div
          .class("flex items-center justify-between gap-2")
          .children(
            h.div
              .class("flex items-center gap-2 text-[13px] font-medium text-foreground")
              .children(icon(h, Sparkles, "size-3.5 text-brand"), "MCP"),
            uiBadge(h, "OAuth", "secondary"),
          ),
        h.p
          .class("text-xs text-muted-foreground")
          .children(tr.t("WorkspaceHome.agents.description")),
        h.div.class("flex items-center justify-between gap-2").children(
          h.pre
            .class(
              "min-w-0 flex-1 overflow-x-auto rounded-lg border border-hairline-tertiary bg-surface-1 px-3 py-1.5 font-mono text-xs text-code-foreground",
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
    const failure = readFailureOf(h.queries.roster);

    return h.div.class("mx-auto flex w-full max-w-4xl flex-col gap-6 p-6").children(
      Option.match(AsyncResult.value(h.queries.roster), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? readFailureAlert(h, failure, {
                fallbackKey: "ChannelsPage.loadFailed",
                locale: h.props.locale,
                onRetry: PlatformsMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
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

          return h.div.class("flex flex-col gap-3").children(
            AsyncResult.isFailure(h.queries.roster) &&
              readFailureAlert(h, failure, {
                fallbackKey: "ChannelsPage.loadFailed",
                locale: h.props.locale,
                onRetry: PlatformsMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            list.length === 0
              ? h.p.class("text-sm text-muted-foreground").children(tr.t("ChannelsPage.empty"))
              : uiListFrame(
                  h,
                  ...[...byPlatform.entries()].map(([platform, count]) =>
                    h.div
                      .key(platform)
                      .class("flex items-center justify-between px-4 py-3 text-sm")
                      .children(
                        h.span
                          .class("inline-flex items-center gap-2 font-medium")
                          .children(
                            uiStatusDot(h, "success"),
                            platformMark(h, platform, "size-4 shrink-0"),
                            tr.t("ChannelsPage.platform", { platform }),
                          ),
                        uiBadge(h, String(count), "secondary"),
                      ),
                  ),
                ),
          );
        },
      }),
    );
  },
});
