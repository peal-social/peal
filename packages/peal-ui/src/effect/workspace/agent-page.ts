import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ArrowUp, X } from "lucide";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiButton, uiInput } from "../primitives";

/** The agent's column: at most `700px` (`--agent-column-width`), centred. */
const columnClass = "mx-auto w-full max-w-(--agent-column-width) min-w-0";

/**
 * The agent's composer (DESIGN.md, Agent; `agentPagePx.composer`): a card
 * with `15px` corners (`rounded-prompt`), a `1px` `--hairline` border that
 * turns `--brand-focus` while focus is in it, `--card` fill and
 * `--shadow-panel`, at least `110px` tall and padded `15px`. The field's text
 * starts `19px` from the card's side, `regular` on a `24px` line; Enter in
 * it sends, as the form's submit. Its toolbar is at the bottom: the tools
 * (picked skills) at the start, and at the end the `28px` round send button,
 * `brand` once there is something to send, otherwise the secondary ring on
 * the card's fill, and disabled.
 */
export const uiAgentComposer = <Msg, RT = never>(
  h: Html.H<Msg>,
  options: {
    readonly value: string;
    /** The field's accessible name. */
    readonly label: string;
    readonly placeholder: string;
    readonly sendLabel: string;
    /** There is text (or a skill) to send. */
    readonly canSend: boolean;
    /** A message is on its way: sending is disabled. */
    readonly busy?: boolean;
    readonly onUpdate: (value: string) => Msg;
    readonly onSubmit: Msg;
    /** Shown at the toolbar's start, such as the picked skills. */
    readonly tools?: readonly View.Input<Msg, RT>[];
  },
) => {
  const enabled = options.canSend && options.busy !== true;

  return h.form
    .attr("data-slot", "agent-composer")
    .on("submit", () => options.onSubmit, { preventDefault: true })
    .class(
      "flex min-h-27.5 w-full flex-col justify-between gap-2 rounded-prompt border border-hairline bg-card p-3.75 shadow-panel transition-[border-color] duration-(--speed-control-fade) ease-control focus-within:border-brand-focus",
    )
    .children(
      uiInput(h, {
        ariaLabel: options.label,
        autocomplete: "off",
        className: "h-6 px-1 text-regular leading-6 font-[400]",
        onUpdate: options.onUpdate,
        placeholder: options.placeholder,
        type: "text",
        value: options.value,
        variant: "plain",
      }),
      h.div
        .attr("data-slot", "agent-composer-toolbar")
        .class("flex items-end justify-between gap-2")
        .children(
          h.div
            .class("flex min-w-0 flex-wrap items-center gap-1")
            .children(...(options.tools ?? [])),
          uiButton(h, {
            ariaLabel: options.sendLabel,
            disabled: !enabled,
            size: "icon-sm",
            type: "submit",
            variant: enabled ? "brand" : "secondary",
          }).children(icon(h, ArrowUp, "size-3.5")),
        ),
    );
};

/**
 * A picked skill in the composer's toolbar: a `24px` pill, padded `0 6px`
 * (`2px` after its remove button), the `--control-hover` tint, its `14px`
 * icon in `--ink-tertiary`, `4px` before its name (`mini` at weight `500` in
 * `--ink-muted`, truncating at `160px`), then a `20px` round remove button
 * named "Remove {name}", which takes a `44px` hit area on coarse pointers.
 */
export const uiAgentComposerPill = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly icon: IconNode;
    readonly removeLabel: string;
    readonly onRemove: Msg;
  },
) =>
  h.span
    .attr("data-slot", "agent-composer-pill")
    .class(
      "inline-flex h-6 max-w-48 min-w-0 items-center gap-1 rounded-full bg-control-hover pr-0.5 pl-1.5 text-ui-xs font-medium text-ink-muted",
    )
    .children(
      icon(h, options.icon, "size-3.5 shrink-0 text-ink-tertiary"),
      h.span.class("max-w-40 min-w-0 truncate").children(options.label),
      h.button
        .attrs({
          "aria-label": options.removeLabel,
          "data-slot": "agent-composer-pill-remove",
          type: "button",
        })
        .on("click", () => options.onRemove)
        .class(
          "relative inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-ink-tertiary outline-none transition-[background-color,color] duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:outline-1 focus-visible:outline-brand-focus pointer-coarse:after:absolute pointer-coarse:after:-inset-3 pointer-coarse:after:content-['']",
        )
        .children(icon(h, X, "size-3")),
    );

/**
 * The suggestions under the composer: a list, named, of rows one under the
 * other, `18px` below the card.
 */
export const uiAgentSuggestions = <Msg, R = never>(
  h: Html.H<Msg>,
  options: { readonly label: string },
  ...rows: readonly View.Input<Msg, R>[]
) =>
  h.ul
    .attrs({ "aria-label": options.label, "data-slot": "agent-suggestions" })
    .class("flex w-full min-w-0 flex-col")
    .children(...rows);

/**
 * One suggestion: a button drawn as a `44px` ghost row (padding `6px 8px`,
 * `8px` corners), its `16px` icon in `--ink-muted`, `8px` before its title
 * (`small` at weight `500`) and, `8px` after it on the same line, its
 * description (`mini` at weight `450` in `--ink-muted`). When the line can't
 * hold both, the description goes under the title and wraps there: the text
 * is never cut, so the row needs no tooltip, and the button's name is all of
 * it. The `--control-hover` tint under the pointer, fading over `150ms`; a
 * `1px` `--brand-focus` focus outline. Pressing it fills the composer: it
 * never sends.
 */
export const uiAgentSuggestion = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly icon: IconNode;
    readonly title: string;
    readonly description: string;
    readonly onPress: Msg;
  },
) =>
  h.li.class("flex min-w-0").children(
    h.button
      .attrs({ "data-slot": "agent-suggestion", type: "button" })
      .on("click", () => options.onPress)
      .class(
        "flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left outline-none transition-[background-color] duration-(--speed-control-fade) ease-control hover:bg-control-hover focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-brand-focus",
      )
      .children(
        icon(h, options.icon, "size-4 shrink-0 text-ink-muted"),
        h.span
          .class("flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5")
          .children(
            h.span
              .class("min-w-0 text-ui font-medium wrap-break-word text-foreground")
              .children(options.title),
            h.span
              .attr("data-slot", "agent-suggestion-description")
              .class("min-w-0 text-ui-xs leading-copy wrap-break-word text-ink-muted")
              .children(options.description),
          ),
      ),
  );

/**
 * A new chat: the composer centred in the panel, across and down. Above it,
 * `24px` up, the title (an `h2`, `large` at weight `500`) and its description
 * (`small` at weight `450` in `--muted-foreground`, `4px` under it), after
 * any alert; under it, `18px` down, the suggestions. All of it within the
 * `700px` column, `16px` from the panel's sides at least.
 */
export const uiAgentNewChat = <Msg, RA = never, RC = never, RS = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description: string;
    readonly alert?: View.Input<Msg, RA>;
    readonly composer: View.Input<Msg, RC>;
    readonly suggestions?: View.Input<Msg, RS>;
  },
) =>
  h.div
    .attr("data-slot", "agent-new-chat")
    .class("grid w-full flex-1 grid-rows-[1fr_auto_1fr] px-4 py-6")
    .children(
      h.div
        .class(cx(columnClass, "flex flex-col justify-end gap-3 pb-6"))
        .children(
          options.alert,
          h.div
            .class("flex flex-col gap-1")
            .children(
              h.h2
                .class("text-large font-medium wrap-break-word text-foreground")
                .children(options.title),
              h.p.class("text-ui text-muted-foreground").children(options.description),
            ),
        ),
      h.div.class(columnClass).children(options.composer),
      h.div.class(cx(columnClass, "pt-4.5")).children(options.suggestions),
    );

/**
 * A chat: its messages in the `700px` column, scrolling, and the composer
 * pinned under them, `16px` from the panel's bottom.
 */
export const uiAgentThread = <Msg, R = never, RC = never>(
  h: Html.H<Msg>,
  options: { readonly composer: View.Input<Msg, RC> },
  ...content: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "agent-thread")
    .class("flex min-h-0 flex-1 flex-col")
    .children(
      h.div
        .class("flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-5")
        .children(h.div.class(cx(columnClass, "flex flex-col gap-4 pb-6")).children(...content)),
      h.div
        .class("shrink-0 px-4 pt-2 pb-4")
        .children(h.div.class(columnClass).children(options.composer)),
    );

/**
 * The person's message: at the end of the line, at most five sixths of
 * the column, its time (`mini` in `--ink-muted`, `tabular-nums`) over a bubble
 * with `15px` corners (`rounded-prompt`) on `--surface-2`, padded `8px 14px`.
 */
export const uiAgentPersonMessage = <Msg, R = never>(
  h: Html.H<Msg>,
  options: { readonly meta: string },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "agent-person-message")
    .class("ml-auto flex max-w-5/6 min-w-0 flex-col items-end gap-1")
    .children(
      h.span.class("text-ui-xs text-ink-muted tabular-nums").children(options.meta),
      h.div
        .class(
          "flex min-w-0 flex-col gap-1.5 rounded-prompt bg-surface-2 px-3.5 py-2 text-foreground",
        )
        .children(...children),
    );

/**
 * The agent's message: plain text in the column, no card, under a line with
 * its name and time (`mini` in `--ink-muted`). Its text is `regular` at
 * weight `450` on a `25.5px` line, a detail page's body.
 */
export const uiAgentReply = <Msg, R = never>(
  h: Html.H<Msg>,
  options: { readonly meta: View.Input<Msg, never> },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "agent-reply")
    .class("flex min-w-0 flex-col gap-1")
    .children(
      h.div
        .class("flex items-center gap-1.5 text-ui-xs text-ink-muted tabular-nums")
        .children(options.meta),
      h.div.class("flex min-w-0 flex-col gap-2").children(...children),
    );

/**
 * A card in a chat, such as a change waiting for approval: `10px` corners
 * (`rounded-card`), `--card` fill, padded `16px`, `--shadow-settings-card`
 * (the panel shadow, with a `1px` `--hairline` ring in dark).
 */
export const uiAgentWidgetCard = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "agent-widget")
    .class("flex min-w-0 flex-col gap-2.5 rounded-card bg-card p-4 text-ui shadow-settings-card")
    .children(...children);
