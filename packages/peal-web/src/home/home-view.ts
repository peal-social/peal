import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { Bot, PenSquare, Radio } from "lucide";
import { SocialPlatform } from "peal-domain-social-accounts/Platform";
import { cx } from "peal-ui/effect/cx";
import { emptyChannelsIllustration } from "peal-ui/effect/empty-illustrations";
import { uiTabs } from "peal-ui/effect/overlays";
import { inputClasses, uiCopyButton, uiLinkButton, uiTag } from "peal-ui/effect/primitives";
import { uiDetailSection } from "peal-ui/effect/workspace/detail-page";
import {
  uiHomePage,
  uiQuickAction,
  uiQuickActions,
  uiSetupBlock,
} from "peal-ui/effect/workspace/home-page";
import type { Agent } from "#home/agents.ts";
import { agents, endpointOf, genericSetupOf, setupOf } from "#home/agents.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

/** The sample prompts the assistant section offers to copy, in order. */
export const promptKeys = ["schedule", "results", "comments"] as const;

const agentOf = (value: string): Agent => agents.find((agent) => agent === value) ?? "claude";

/**
 * The workspace's Home (DESIGN.md, Home), drawn from plain data so the page
 * and the workbench draw the same thing: the workspace's name and the line
 * under it; the "Get started" block while no channel is connected (its
 * place kept while the channels load); the quick actions (connect a channel,
 * except while the block offers it; a new post and a new chat with the
 * agent, for those allowed to); then "Connect your assistant", with a tab
 * per assistant, its setup to copy, the configuration most other assistants
 * take, and prompts to try.
 */
export const homeView = <Msg, RA = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly workspaceId: string;
    /** The workspace's name; `null` until it is known (drawn as a skeleton). */
    readonly workspaceName: string | null;
    readonly origin: string;
    /** May write posts (`post:write` or `post:schedule`): the "New post" row. */
    readonly canCreate: boolean;
    /** May use the assistant (`assistant:use`): the "New chat" row. */
    readonly canAskAgent: boolean;
    /** How many channels the workspace has connected; `null` until known. */
    readonly connected: number | null;
    readonly selectedAgent: Agent;
    readonly copiedKey: string | null;
    readonly showOtherConfig: boolean;
    readonly alert?: View.Input<Msg, RA>;
    readonly onSelectAgent: (agent: Agent) => Msg;
    /**
     * Copies `text`; `target` is the id of the element holding it, selected
     * when the clipboard refuses so the person can copy it by hand.
     */
    readonly onCopy: (key: string, text: string, target: string) => Msg;
    /** The read-only setup field took focus: select its text (`target`). */
    readonly onFocusField: (target: string) => Msg;
    readonly onToggleOtherConfig: Msg;
  },
) => {
  const tr = createTranslator(options.locale);
  const ws = options.workspaceId;
  const href = (rest: string) => localizePath(`/${ws}${rest}`, options.locale);
  const copied = (key: string) => options.copiedKey === key;

  const mcpUrl = endpointOf(options.origin);
  const agent = options.selectedAgent;
  const setup = setupOf(agent, mcpUrl);
  const agentName = tr.t(`WorkspaceHome.agents.list.${agent}.name`);
  const agentCopyKey = `agent:${agent}`;
  const genericConfig = genericSetupOf(mcpUrl);
  const setupFieldId = `home-setup-${ws}`;
  const otherConfigId = `home-other-config-${ws}`;
  const genericConfigId = `home-generic-config-${ws}`;
  const promptTextId = (promptKey: string) => `home-prompt-${promptKey}-${ws}`;

  const setupPanel = h.div.class("flex min-w-0 flex-col gap-2").children(
    h.label
      .attr("for", setupFieldId)
      .class("text-ui font-medium text-foreground")
      .children(tr.t(`WorkspaceHome.agents.list.${agent}.how`)),
    h.div.class("flex min-w-0 flex-wrap items-center gap-2").children(
      h.input
        .attrs({
          autocomplete: "off",
          "data-slot": "input",
          id: setupFieldId,
          readonly: "",
          spellcheck: "false",
          type: "text",
          value: setup.text,
        })
        .class(cx(inputClasses, "flex-1 basis-60 font-mono text-code-foreground"))
        .on("focus", () => options.onFocusField(setupFieldId)),
      uiCopyButton(h, {
        copied: copied(agentCopyKey),
        copiedLabel: tr.t("WorkspaceHome.copied"),
        label: tr.t("WorkspaceHome.agents.copy", { agent: agentName }),
        onCopy: options.onCopy(agentCopyKey, setup.text, setupFieldId),
      }),
    ),
    h.p
      .class("text-ui-xs leading-copy text-muted-foreground")
      .children(tr.t("WorkspaceHome.quickstart.agent.signIn")),
  );

  const otherConfig = h.div.class("flex min-w-0 flex-col items-start gap-2").children(
    // A ghost text button that wraps (a long French label on a phone), set
    // 8px out so its text lines up with the column's edge.
    Button(h, {
      element: h.button
        .attrs({
          "aria-controls": otherConfigId,
          "aria-expanded": options.showOtherConfig ? "true" : "false",
          "data-size": "xs",
          "data-slot": "button",
          type: "button",
        })
        .class(
          "-ml-2 inline-flex min-h-7 max-w-[calc(100%+0.5rem)] cursor-pointer items-center rounded-lg px-2 py-1.5 text-left text-ui-xs font-medium text-ink-tertiary outline-none transition-[background-color,color] duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-brand-focus aria-expanded:bg-control-hover aria-expanded:text-foreground",
        ),
      onPress: options.onToggleOtherConfig,
      props: {},
    }).children(tr.t("WorkspaceHome.quickstart.agent.other")),
    h.div
      .attr("id", otherConfigId)
      .class("w-full min-w-0")
      .children(
        options.showOtherConfig &&
          h.div.class("flex min-w-0 flex-wrap items-start gap-2").children(
            h.pre
              .attrs({ id: genericConfigId, tabindex: "0" })
              .class(
                "min-w-0 flex-1 basis-60 overflow-x-auto rounded-lg border border-input px-3 py-1.5 font-mono text-ui-xs leading-copy text-code-foreground",
              )
              .children(genericConfig),
            uiCopyButton(h, {
              copied: copied("generic"),
              copiedLabel: tr.t("WorkspaceHome.copied"),
              label: tr.t("WorkspaceHome.copy"),
              onCopy: options.onCopy("generic", genericConfig, genericConfigId),
            }),
          ),
      ),
  );

  const prompts = h.div.class("flex min-w-0 flex-col gap-1").children(
    h.h3
      .class("text-ui font-medium text-ink-muted")
      .children(tr.t("WorkspaceHome.quickstart.agent.try")),
    h.ul.class("flex min-w-0 flex-col").children(
      ...promptKeys.map((promptKey) => {
        const label = tr.t(`WorkspaceHome.quickstart.agent.prompts.${promptKey}.label`);
        const text = tr.t(`WorkspaceHome.quickstart.agent.prompts.${promptKey}.text`);
        const copyKey = `prompt:${promptKey}`;

        return h.li
          .key(promptKey)
          .attr("data-slot", "home-prompt")
          .class("flex min-w-0 items-center gap-3 py-2")
          .children(
            h.div
              .class("flex min-w-0 flex-1 flex-col gap-0.5")
              .children(
                h.span.class("text-ui font-medium text-foreground").children(label),
                h.p
                  .attr("id", promptTextId(promptKey))
                  .class("text-ui-xs leading-copy text-ink-muted")
                  .children(text),
              ),
            uiCopyButton(h, {
              ariaLabel: copied(copyKey)
                ? tr.t("WorkspaceHome.quickstart.agent.copiedPrompt", { prompt: label })
                : tr.t("WorkspaceHome.quickstart.agent.copyPrompt", { prompt: label }),
              copied: copied(copyKey),
              onCopy: options.onCopy(copyKey, text, promptTextId(promptKey)),
            }),
          );
      }),
    ),
  );

  const quickActions = [
    // "Get started" offers to connect a channel while there is none.
    options.connected !== 0 &&
      uiQuickAction(h, {
        ...(options.connected === null
          ? {}
          : {
              detail: tr.t("ChannelsPage.catalogue.connected", { count: options.connected }),
            }),
        href: href("/channels/new"),
        icon: Radio,
        label: tr.t("WorkspaceHome.channels.connect"),
      }),
    options.canCreate &&
      uiQuickAction(h, {
        detail: tr.t("WorkspaceHome.newPostDetail"),
        href: href("/posts/new"),
        icon: PenSquare,
        label: tr.t("WorkspaceShell.pages.newPost"),
      }),
    options.canAskAgent &&
      uiQuickAction(h, {
        detail: tr.t("Agent.welcomeLine"),
        href: href("/agent"),
        icon: Bot,
        label: tr.t("Agent.newChat"),
      }),
  ].filter((action) => action !== false);

  return uiHomePage(
    h,
    {
      ...(options.alert !== undefined ? { alert: options.alert } : {}),
      description: tr.t("WorkspaceHome.description"),
      title: options.workspaceName,
    },
    // The block shows once the channels are known and none is connected; while
    // they load its place is kept (no shift), unless reading them failed.
    (options.connected === 0 || (options.connected === null && options.alert === undefined)) &&
      uiSetupBlock(h, {
        actions: [
          uiLinkButton(h, { href: href("/channels/new"), size: "sm", variant: "brand" }).children(
            tr.t("WorkspaceHome.channels.connect"),
          ),
          uiLinkButton(h, { href: href("/platforms"), size: "sm", variant: "outline" }).children(
            tr.t("WorkspaceShell.pages.platforms"),
          ),
        ],
        description: tr.t("WorkspaceHome.channels.description", {
          count: SocialPlatform.literals.length,
        }),
        id: `home-get-started-${ws}`,
        illustration: emptyChannelsIllustration(h),
        pending: options.connected === null,
        title: tr.t("WorkspaceHome.channels.title"),
      }),
    quickActions.length > 0 &&
      uiQuickActions(h, { label: tr.t("WorkspaceHome.quickActions") }, ...quickActions),
    uiDetailSection(
      h,
      {
        accessory: uiTag(h, { label: "MCP · OAuth" }),
        description: tr.t("WorkspaceHome.agents.description"),
        slot: "home-assistant",
        title: tr.t("WorkspaceHome.quickstart.agent.connect"),
      },
      uiTabs(h, {
        ariaLabel: tr.t("WorkspaceHome.quickstart.agent.which"),
        key: `home-agents-${ws}`,
        onChange: (value) => options.onSelectAgent(agentOf(value)),
        panel: () => setupPanel,
        tabs: agents.map((value) => ({
          label: tr.t(`WorkspaceHome.agents.list.${value}.name`),
          value,
        })),
        value: agent,
        wrap: true,
      }),
      otherConfig,
      h.div.class("mt-5").children(prompts),
    ),
  );
};
