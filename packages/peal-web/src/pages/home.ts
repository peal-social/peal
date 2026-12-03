import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bot, PenSquare, Radio, Sparkles } from "lucide";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import { uiBadge, uiCard, uiLinkButton, uiListFrame, uiSkeleton } from "peal-ui/effect/primitives";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Workspace Home Page
// ---------------------------------------------------------------------------

export const WorkspaceHomePage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "WorkspaceHomePage",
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
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const href = (rest: string) => localizePath(`/${ws}${rest}`, h.props.locale);

    const accounts = AsyncResult.match(h.queries.roster, {
      onFailure: () => null,
      onInitial: () => {},
      onSuccess: ({ value }) =>
        Option.match(value.state, {
          onNone: () => [],
          onSome: (s) => Object.values(s.accounts),
        }),
    });

    const mcpUrl =
      globalThis.location === undefined
        ? "https://app.peal.social/api/mcp"
        : `${globalThis.location.origin}/api/mcp`;

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-6 p-6").children(
      // Quickstart cards
      h.div.class("grid gap-4 sm:grid-cols-3").children(
        uiCard(h).children(
          h.h2
            .class("flex items-center gap-2 font-medium text-foreground")
            .children(
              icon(h, Radio, "size-4 text-brand"),
              accounts !== undefined && accounts !== null && accounts.length === 0
                ? tr.t("WorkspaceHome.channels.title")
                : tr.t("WorkspaceShell.pages.channels"),
            ),
          h.p.class("text-xs text-muted-foreground").children(
            accounts === undefined
              ? tr.t("WorkspaceHome.channels.title")
              : tr.t("ChannelsPage.catalogue.connected", {
                  count: accounts?.length ?? 0,
                }),
          ),
          uiLinkButton(h, {
            href: href("/channels/new"),
            size: "sm",
            variant: "outline",
          }).children(tr.t("WorkspaceHome.channels.connect")),
        ),
        uiCard(h).children(
          h.div
            .class("flex items-center gap-2 font-medium text-foreground")
            .children(
              icon(h, PenSquare, "size-4 text-brand"),
              tr.t("WorkspaceShell.pages.newPost"),
            ),
          h.p.class("text-xs text-muted-foreground").children(tr.t("WorkspaceHome.subtitle")),
          uiLinkButton(h, {
            href: href("/posts/new"),
            size: "sm",
            variant: "default",
          }).children(tr.t("WorkspaceShell.pages.newPost")),
        ),
        uiCard(h).children(
          h.div
            .class("flex items-center gap-2 font-medium text-foreground")
            .children(icon(h, Bot, "size-4 text-brand"), tr.t("WorkspaceShell.pages.agent")),
          h.p.class("text-xs text-muted-foreground").children(tr.t("Agent.welcomeLine")),
          uiLinkButton(h, {
            href: href("/agent"),
            size: "sm",
            variant: "outline",
          }).children(tr.t("Agent.newChat")),
        ),
      ),
      // MCP endpoint setup card
      uiCard(h).children(
        h.div
          .class("flex items-center justify-between gap-2")
          .children(
            h.div
              .class("flex items-center gap-2 font-medium text-foreground")
              .children(icon(h, Sparkles, "size-4 text-brand"), "MCP"),
            uiBadge(h, "OAuth", "secondary"),
          ),
        h.p
          .class("text-xs text-muted-foreground")
          .children(tr.t("WorkspaceHome.agents.description")),
        h.pre
          .class(
            "overflow-x-auto rounded-lg bg-code-background px-3 py-2 font-mono text-xs text-code-foreground",
          )
          .children(mcpUrl),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// PealAPI Platforms Page
// ---------------------------------------------------------------------------

export const PlatformsPage = Html.component({
  message: UiSchema.TaggedEnum({}),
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
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-6 p-6").children(
      AsyncResult.match(h.queries.roster, {
        onFailure: () =>
          h.p.class("text-sm text-destructive-text").children(tr.t("ChannelsPage.loadFailed")),
        onInitial: () =>
          h.div
            .class("flex flex-col gap-2")
            .children(uiSkeleton(h, "h-12 w-full"), uiSkeleton(h, "h-12 w-full")),
        onSuccess: ({ value }) => {
          const list = Option.match(value.state, {
            onNone: () => [],
            onSome: (s) => Object.values(s.accounts),
          });

          const byPlatform = new Map<string, number>();

          for (const acc of list) {
            byPlatform.set(acc.platform, (byPlatform.get(acc.platform) ?? 0) + 1);
          }

          return list.length === 0
            ? h.p.class("text-sm text-muted-foreground").children(tr.t("ChannelsPage.empty"))
            : uiListFrame(
                h,
                ...[...byPlatform.entries()].map(([platform, count]) =>
                  h.div
                    .key(platform)
                    .class("flex items-center justify-between px-4 py-3 text-sm")
                    .children(
                      h.span
                        .class("inline-flex items-center gap-2 font-medium capitalize")
                        .children(platformMark(h, platform, "size-4 shrink-0"), platform),
                      uiBadge(h, String(count), "secondary"),
                    ),
                ),
              );
        },
      }),
    );
  },
});
