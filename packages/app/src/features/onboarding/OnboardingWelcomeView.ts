import { PealBadge, PealButton, PealIcon, pealIcons, PealInput, PealMarkSvg } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

export interface OnboardingWelcomeViewOptions<M> {
  readonly email: string;
  readonly helpOpen: boolean;
  readonly onChangeWorkspaceName?: (value: string) => M;
  readonly onSelectAgency: M;
  readonly onSelectCreator: M;
  readonly onSwitchAccount: M;
  readonly onToggleHelp: M;
  readonly selectedPlan?: string | null;
  readonly submitting?: boolean;
  readonly switchAccountNotice: boolean;
  readonly workspaceName?: string;
}

/**
 * Full-screen minimalist `/onboarding/welcome` role selection & workspace bootstrap flow.
 * Fading 44px hairline grid + low-opacity Peal palette ambient top glow in light and dark modes.
 */
export const OnboardingWelcomeView = <M>(h: Html.H<M>, options: OnboardingWelcomeViewOptions<M>) =>
  h.div
    .class(
      "relative flex min-h-screen flex-col justify-between overflow-hidden bg-background text-foreground",
    )
    .children(
      // Fading 44px hairline grid + soft top-edge glow
      h.div
        .attr("aria-hidden", "true")
        .class("peal-welcome-grid pointer-events-none absolute inset-0"),
      h.div
        .attr("aria-hidden", "true")
        .class("peal-welcome-glow pointer-events-none absolute inset-x-0 top-0 h-80"),

      // Top brand mark + wordmark
      h.header
        .class("relative z-10 flex items-center justify-center px-6 pt-10 pb-4")
        .children(
          h.div
            .class("inline-flex items-center gap-2")
            .children(
              PealMarkSvg(h, { idPrefix: "welcome-mark", size: 24 }),
              h.span
                .class("text-[15px] font-semibold tracking-[-0.02em] text-foreground")
                .children("peal"),
            ),
        ),

      // Centered heading + optional workspace name + two side-by-side onboarding cards
      h.main
        .class(
          "relative z-10 mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-6 py-8",
        )
        .children(
          h.div.class("mx-auto max-w-xl text-center").children(
            options.selectedPlan !== undefined &&
              options.selectedPlan !== null &&
              options.selectedPlan.trim().length > 0 &&
              h.div.class("mb-2 flex justify-center").children(
                PealBadge(h, {
                  label: `Selected plan: ${options.selectedPlan}`,
                  tone: "blue",
                }),
              ),
            h.h1
              .class("text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-3xl")
              .children("Welcome to Peal"),
            h.p
              .class("mt-2.5 text-sm text-muted-foreground sm:text-[15px]")
              .children("Tell us how you'll use Peal, and we'll tailor your workspace."),
          ),
          options.onChangeWorkspaceName !== undefined &&
            h.div.class("mx-auto mt-6 w-full max-w-md").children(
              PealInput(h, {
                id: "onboarding-workspace-name",
                label: "Workspace name",
                onInput: options.onChangeWorkspaceName,
                placeholder: "My Studio",
                value: options.workspaceName ?? "",
              }),
            ),
          h.div.class("mt-8 grid grid-cols-1 gap-4 md:grid-cols-2").children(
            // Card 1: For creators
            h.section
              .class(
                "flex flex-col justify-between overflow-hidden rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-zinc-300 dark:shadow-none dark:hover:border-zinc-700",
              )
              .children(
                h.div.class("space-y-4 p-6").children(
                  h.div
                    .class(
                      "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#415eee]/20 bg-[#415eee]/8 dark:border-[#6c83f3]/30 dark:bg-[#415eee]/20",
                    )
                    .children(
                      PealIcon(h, pealIcons.sparkles, "h-4 w-4 text-[#415eee] dark:text-[#c3cffc]"),
                    ),
                  h.div
                    .class("space-y-1.5")
                    .children(
                      h.h2
                        .class("text-[15px] font-semibold tracking-[-0.01em] text-foreground")
                        .children("For creators"),
                      h.p
                        .class("text-[13px] leading-relaxed text-muted-foreground")
                        .children(
                          "Plan, schedule, and grow your own connections with a unified calendar, Day-1 organic analytics, and native MCP & API workflows.",
                        ),
                    ),
                  h.div.class("pt-1").children(
                    PealButton(h, {
                      children: [
                        options.submitting === true
                          ? "Setting up workspace…"
                          : "Continue as a creator",
                      ],
                      className: "w-full",
                      disabled: options.submitting === true,
                      onPress: options.onSelectCreator,
                      variant: "primary",
                    }),
                  ),
                ),
                h.footer
                  .class(
                    "border-t border-border bg-sidebar px-6 py-3 text-xs text-muted-foreground",
                  )
                  .children("Single workspace · Connect accounts in 1 click"),
              ),

            // Card 2: For agencies
            h.section
              .class(
                "flex flex-col justify-between overflow-hidden rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-zinc-300 dark:shadow-none dark:hover:border-zinc-700",
              )
              .children(
                h.div.class("space-y-4 p-6").children(
                  h.div
                    .class(
                      "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#9278f5]/25 bg-[#9278f5]/10 dark:border-[#b9a6ff]/30 dark:bg-[#9278f5]/20",
                    )
                    .children(
                      PealIcon(
                        h,
                        pealIcons.building2,
                        "h-4 w-4 text-[#5b21b6] dark:text-[#dcd2ff]",
                      ),
                    ),
                  h.div
                    .class("space-y-1.5")
                    .children(
                      h.h2
                        .class("text-[15px] font-semibold tracking-[-0.01em] text-foreground")
                        .children("For agencies"),
                      h.p
                        .class("text-[13px] leading-relaxed text-muted-foreground")
                        .children(
                          "Manage multiple client workspaces with zero-login OAuth connect links, weekly client approval batches, and unlimited team seats.",
                        ),
                    ),
                  h.div.class("pt-1").children(
                    PealButton(h, {
                      children: [
                        options.submitting === true
                          ? "Setting up workspace…"
                          : "Continue as an agency",
                      ],
                      className: "w-full",
                      disabled: options.submitting === true,
                      onPress: options.onSelectAgency,
                      variant: "primary",
                    }),
                  ),
                ),
                h.footer
                  .class(
                    "border-t border-border bg-sidebar px-6 py-3 text-xs text-muted-foreground",
                  )
                  .children("Multi-workspace · Client connect & review links"),
              ),
          ),
        ),

      // Footer bar: bottom-left signed-in identity + switch user, bottom-right circular `?` help
      h.footer
        .class("relative z-10 flex flex-wrap items-end justify-between gap-4 px-6 pb-6 pt-4")
        .children(
          h.div.class("space-y-2").children(
            options.email.trim().length > 0 &&
              h.p
                .class("text-xs text-muted-foreground")
                .children(
                  "You're signed in as ",
                  h.span.class("font-medium text-foreground").children(options.email),
                ),
            h.div.class("flex flex-wrap items-center gap-2").children(
              PealButton(h, {
                children: ["Sign in as a different user"],
                onPress: options.onSwitchAccount,
                size: "sm",
                variant: "secondary",
              }),
              options.switchAccountNotice &&
                h.span
                  .class("text-xs text-muted-foreground")
                  .children("Signing out to switch accounts…"),
            ),
          ),
          h.div.class("relative").children(
            options.helpOpen &&
              h.div
                .attrs({ "aria-label": "Onboarding help", role: "dialog" })
                .class(
                  "absolute right-0 bottom-full z-20 mb-2 w-72 rounded-xl border border-border bg-card p-4 text-xs shadow-xl shadow-zinc-950/10 dark:shadow-black/50",
                )
                .children(
                  h.p.class("font-semibold text-foreground").children("Need help getting started?"),
                  h.p
                    .class("mt-1 leading-relaxed text-muted-foreground")
                    .children(
                      "You can switch between creator and agency workflows or add workspaces anytime from the top-left switcher.",
                    ),
                  h.p
                    .class("mt-2 font-mono text-[11px] text-muted-foreground")
                    .children("Self-hosted AGPL-3.0 · $0 · Unlimited seats"),
                ),
            h.button
              .attrs({
                "aria-expanded": options.helpOpen ? "true" : "false",
                "aria-label": "Onboarding help",
                title: "Help",
                type: "button",
              })
              .class(
                "inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-xs font-semibold text-muted-foreground shadow-2xs transition-colors hover:border-zinc-400 hover:text-foreground dark:hover:border-zinc-600 cursor-pointer",
              )
              .on("click", options.onToggleHelp)
              .children("?"),
          ),
        ),
    );
