import type { Html } from "effect/ui/html";
import { Check } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatHandle } from "#lib/platforms";
import type { ConnectChoiceOption } from "#sync/connect";

export interface ChooseAccountsListOptions<Msg> {
  readonly options: ReadonlyArray<ConnectChoiceOption>;
  readonly pickedIds: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly errorId?: string | undefined;
  readonly maxHeightClass?: string | undefined;
  readonly onToggle: (platformAccountId: string) => Msg;
}

/**
 * Shared accessible multi-account picker rendered when a platform authorization
 * returns `_tag: "Choose"` (used by both `ConnectChannelDialog` and
 * `ConnectCallbackScreen`).
 */
export const renderChooseAccountsList = <Msg>(
  h: Html.H<Msg>,
  opts: ChooseAccountsListOptions<Msg>,
) =>
  h.div
    .attrs({
      role: "group",
      "aria-label": t("connect.dialog.chooseHeading"),
      "aria-describedby": opts.errorId,
    })
    .class(cn("flex flex-col gap-1.5 overflow-y-auto", opts.maxHeightClass ?? "max-h-[36dvh]"))
    .children(
      ...opts.options.map((option) => {
        const picked = opts.pickedIds.includes(option.platformAccountId);
        const handleText = formatHandle(option.handle);
        const primaryLabel = option.displayName ?? handleText;
        const showSecondaryHandle =
          option.displayName !== null && handleText !== "" && handleText !== option.displayName;
        return h.button
          .key(option.platformAccountId)
          .attrs({
            type: "button",
            role: "checkbox",
            "aria-checked": picked ? "true" : "false",
            disabled: opts.disabled ? "" : undefined,
          })
          .class(
            cn(
              "flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-control " +
                "border-[0.5px] px-3 py-2 text-left transition-[background-color,border-color] duration-120 " +
                "disabled:cursor-not-allowed disabled:opacity-50",
              picked
                ? "border-brand bg-brand-soft/40 text-ink-primary"
                : "border-hairline bg-surface-subtle text-ink-secondary hover:bg-surface-active/60",
            ),
          )
          .on("click", opts.onToggle(option.platformAccountId))
          .children(
            h.div
              .class("flex min-w-0 flex-1 flex-col")
              .children(
                h.span
                  .class("truncate text-[13px] font-medium text-ink-primary")
                  .children(primaryLabel),
                showSecondaryHandle
                  ? h.span.class("truncate text-xs text-ink-tertiary").children(handleText)
                  : undefined,
              ),
            h.span
              .attr("aria-hidden", "true")
              .class(
                cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-[4px] border",
                  picked
                    ? "border-brand bg-brand text-brand-foreground"
                    : "border-control bg-canvas",
                ),
              )
              .children(picked ? icon(h, Check, { class: "size-3" }) : undefined),
          );
      }),
    );
