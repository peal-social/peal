import type { PlanTier } from "@peal/shared/Pricing";
import { cx, pealButton, pealModal, pealPlatformAvatar } from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { SampleWorkspace } from "../../state/WorkspaceData.ts";
import { accountLimitOnPlan } from "../../state/WorkspaceData.ts";

interface KeepAccountsModalOptions<M> {
  readonly keptAccountIds: readonly string[];
  readonly onClose: M;
  readonly onConfirm: M;
  readonly onToggle: (connectionId: string) => M;
  readonly planName: string;
  readonly submitting: boolean;
  readonly tier: PlanTier;
  readonly workspace: SampleWorkspace;
}

/** Asks which accounts stay active before a move to a plan that covers fewer of them. */
export const keepAccountsModal = <M>(h: Html.H<M>, options: KeepAccountsModalOptions<M>) => {
  const limit =
    accountLimitOnPlan(options.workspace, options.tier) ?? options.keptAccountIds.length;
  const { connections } = options.workspace;
  const pausedCount = Math.max(0, connections.length - limit);
  const full = options.keptAccountIds.length >= limit;

  return pealModal(h, {
    children: [
      h.p
        .class("txt-small text-ui-fg-subtle")
        .children(
          `Paused accounts stay connected and keep their history, but their scheduled posts won't go out. Upgrade to bring them all back.`,
        ),
      h.div
        .attrs({ "aria-label": "Accounts to keep active", role: "group" })
        .class("space-y-1 rounded-lg border border-ui-border-base bg-ui-bg-subtle p-1.5")
        .children(
          connections.map((connection) => {
            const kept = options.keptAccountIds.includes(connection.id);
            const disabled = !kept && full;
            let rowStateClass =
              "cursor-pointer border-transparent bg-ui-bg-base hover:bg-ui-bg-base-hover";
            if (disabled) {
              rowStateClass = "cursor-not-allowed border-transparent bg-ui-bg-base opacity-50";
            } else if (kept) {
              rowStateClass =
                "cursor-pointer border-ui-border-interactive bg-ui-bg-highlight hover:bg-ui-bg-highlight";
            }

            const row = h.button
              .key(`keep-${connection.id}`)
              .attrs({
                "aria-checked": kept ? "true" : "false",
                role: "checkbox",
                type: "button",
                ...(disabled ? { disabled: "" } : {}),
              })
              .class(
                cx(
                  "flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition-fg focus-visible:shadow-borders-focus focus-visible:outline-none",
                  rowStateClass,
                ),
              );

            return (disabled ? row : row.on("click", options.onToggle(connection.id))).children(
              h.span
                .attrs({ "aria-hidden": "true", "data-slot": "checkbox" })
                .class(
                  cx(
                    "inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[3px] text-[10px] leading-none font-semibold transition-fg",
                    kept
                      ? "bg-ui-bg-interactive text-ui-fg-on-color shadow-borders-interactive-with-shadow"
                      : "bg-ui-bg-base text-transparent shadow-borders-base",
                  ),
                )
                .children(kept ? "✓" : ""),
              pealPlatformAvatar(h, { platform: connection.platform }),
              h.span
                .class("min-w-0 flex-1")
                .children(
                  h.span
                    .class("block truncate txt-compact-small-plus text-ui-fg-base")
                    .children(connection.name),
                  h.span
                    .class("block truncate txt-compact-xsmall text-ui-fg-subtle")
                    .children(connection.handle),
                ),
            );
          }),
        ),
      h.p
        .attr("aria-live", "polite")
        .class("txt-compact-xsmall tabular-nums text-ui-fg-subtle")
        .children(
          full
            ? `${String(options.keptAccountIds.length)} of ${String(limit)} chosen. Uncheck one to select another.`
            : `${String(options.keptAccountIds.length)} of ${String(limit)} chosen. Peal fills the rest with your busiest accounts.`,
        ),
    ],
    description: `${options.planName} covers ${String(limit)} accounts and you have ${String(connections.length)}, so ${String(pausedCount)} will be paused.`,
    footer: [
      pealButton(h, {
        children: [options.submitting ? "Saving…" : `Continue to ${options.planName}`],
        disabled: options.submitting,
        onPress: options.onConfirm,
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Keep current plan"],
        disabled: options.submitting,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: options.submitting === true,
    title: "Choose the accounts to keep",
  });
};
