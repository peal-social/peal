import type { PlanTier } from "@peal/shared/Pricing";
import { cx, PealButton, PealModal, PealPlatformAvatar } from "@peal/ui/app";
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
export const KeepAccountsModal = <M>(h: Html.H<M>, options: KeepAccountsModalOptions<M>) => {
  const limit =
    accountLimitOnPlan(options.workspace, options.tier) ?? options.keptAccountIds.length;
  const { connections } = options.workspace;
  const pausedCount = Math.max(0, connections.length - limit);
  const full = options.keptAccountIds.length >= limit;

  return PealModal(h, {
    children: [
      h.p
        .class("text-[13px] leading-relaxed text-muted-foreground")
        .children(
          `Paused accounts stay connected and keep their history, but their scheduled posts won't go out. Upgrade to bring them all back.`,
        ),
      h.div
        .attrs({ "aria-label": "Accounts to keep active", role: "group" })
        .class("space-y-1 rounded-xl border border-border p-1.5")
        .children(
          connections.map((connection) => {
            const kept = options.keptAccountIds.includes(connection.id);
            const disabled = !kept && full;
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
                  "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-muted",
                ),
              );

            return (disabled ? row : row.on("click", options.onToggle(connection.id))).children(
              h.span
                .attr("aria-hidden", "true")
                .class(
                  cx(
                    "flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] leading-none",
                    kept
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background",
                  ),
                )
                .children(kept ? "✓" : ""),
              PealPlatformAvatar(h, { platform: connection.platform }),
              h.span
                .class("min-w-0 flex-1")
                .children(
                  h.span
                    .class("block truncate text-[13px] font-medium text-foreground")
                    .children(connection.name),
                  h.span
                    .class("block truncate text-xs text-muted-foreground")
                    .children(connection.handle),
                ),
            );
          }),
        ),
      h.p
        .attr("aria-live", "polite")
        .class("text-xs tabular-nums text-muted-foreground")
        .children(
          full
            ? `${String(options.keptAccountIds.length)} of ${String(limit)} chosen. Uncheck one to select another.`
            : `${String(options.keptAccountIds.length)} of ${String(limit)} chosen. Peal fills the rest with your busiest accounts.`,
        ),
    ],
    description: `${options.planName} covers ${String(limit)} accounts and you have ${String(connections.length)}, so ${String(pausedCount)} will be paused.`,
    footer: [
      PealButton(h, {
        children: ["Keep current plan"],
        disabled: options.submitting,
        onPress: options.onClose,
        size: "sm",
        variant: "secondary",
      }),
      PealButton(h, {
        children: [options.submitting ? "Saving…" : `Continue to ${options.planName}`],
        disabled: options.submitting,
        onPress: options.onConfirm,
        size: "sm",
        variant: "primary",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: options.submitting === true,
    title: "Choose the accounts to keep",
  });
};
