import { PealBadge, PealButton, PealIcon, pealIcons, PealMarkSvg } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

interface OnboardingWelcomeViewOptions<M> {
  readonly email: string;
  readonly helpOpen: boolean;
  readonly isSelfHosted?: boolean;
  readonly onChangeWorkspaceName?: (value: string) => M;
  readonly onDeleteAccount?: M;
  readonly onSelectAgency: M;
  readonly onSelectCreator: M;
  readonly onSwitchAccount: M;
  readonly onToggleHelp: M;
  readonly selectedPlan?: string | null;
  readonly submitting?: boolean;
  readonly switchAccountNotice: boolean;
  readonly workspaceName?: string;
}

const onboardingSteps = [
  {
    active: true,
    description: "Choose a creator or agency control-plane preset.",
    number: "1",
    title: "Workspace profile",
  },
  {
    active: false,
    description: "Connect channels across 8 supported networks or issue client OAuth links.",
    number: "2",
    title: "Connect channels",
  },
  {
    active: false,
    description: "Schedule posts, inspect organic reach, and review ad proposals.",
    number: "3",
    title: "Publish & optimize",
  },
] as const;

/**
 * Two-column onboarding layout for Peal `/onboarding/welcome`:
 * clean split two-column layout on desktop (flow on left, step tracker panel on right)
 * with full-width single column on mobile and bottom identity/help bar.
 */
export const OnboardingWelcomeView = <M>(h: Html.H<M>, options: OnboardingWelcomeViewOptions<M>) =>
  h.div
    .class(
      "grid min-h-dvh grid-cols-1 bg-white text-foreground lg:grid-cols-2 dark:bg-obsidian-950",
    )
    .children(
      // Left column: branding, onboarding flow, footer
      h.div.class("flex min-h-dvh flex-col justify-between px-6 py-8 lg:px-12 lg:py-10").children(
        h.header.class("mx-auto flex w-full max-w-lg items-center justify-between").children(
          h.div
            .class("inline-flex items-center gap-2.5")
            .children(
              PealMarkSvg(h, { idPrefix: "welcome-mark", size: 24 }),
              h.span
                .class("text-[15px] font-semibold tracking-[-0.02em] text-gray-950 dark:text-white")
                .children("Peal"),
            ),
          options.selectedPlan !== undefined &&
            options.selectedPlan !== null &&
            options.selectedPlan.trim().length > 0 &&
            PealBadge(h, {
              label: `Selected plan: ${options.selectedPlan}`,
              pill: true,
              tone: "blue",
            }),
        ),

        h.main.class("mx-auto my-auto flex w-full max-w-lg flex-col gap-7 py-10").children(
          h.div
            .class("space-y-2")
            .children(
              h.h1
                .class(
                  "text-2xl font-medium tracking-[-0.02em] text-gray-950 sm:text-3xl dark:text-white",
                )
                .children("Welcome to Peal"),
              h.p
                .class("text-sm leading-relaxed text-gray-500 dark:text-obsidian-400")
                .children("Tell us how you'll use Peal, and we'll tailor your workspace."),
            ),

          options.onChangeWorkspaceName !== undefined &&
            (() => {
              const onChangeName = options.onChangeWorkspaceName;

              return h.div.class("space-y-1.5").children(
                h.label
                  .attr("for", "onboarding-workspace-name")
                  .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
                  .children("Workspace name"),
                h.input
                  .attrs({
                    "aria-describedby": "onboarding-workspace-name-hint",
                    "data-slot": "input",
                    id: "onboarding-workspace-name",
                    maxlength: "48",
                    name: "onboarding-workspace-name",
                    placeholder: "My Studio",
                    type: "text",
                  })
                  .class(
                    "block h-10 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-950 shadow-xs placeholder:text-gray-500 transition-[border-color,box-shadow] duration-150 focus:border-blue-400 focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:placeholder:text-obsidian-400 dark:focus:border-obsidian-500 dark:focus:ring-obsidian-500/20",
                  )
                  .value(options.workspaceName ?? "")
                  .on("input", ({ value }) => onChangeName(value)),
                h.p
                  .attr("id", "onboarding-workspace-name-hint")
                  .class("text-xs text-gray-500 dark:text-obsidian-400")
                  .children("Optional — you can rename this later (max 48 characters)."),
              );
            })(),

          h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
            h.section
              .class(
                "flex flex-col justify-between overflow-hidden rounded-2xl border border-gray-200 bg-white transition-colors hover:border-gray-300 dark:border-obsidian-700 dark:bg-obsidian-900 dark:hover:border-obsidian-500",
              )
              .children(
                h.div.class("flex flex-1 flex-col items-start gap-4 p-5").children(
                  h.div
                    .class(
                      "inline-flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300",
                    )
                    .children(PealIcon(h, pealIcons.sparkles, "h-4 w-4")),
                  h.div
                    .class("space-y-1")
                    .children(
                      h.h2
                        .class("text-sm font-medium text-gray-950 dark:text-white")
                        .children("For creators"),
                      h.p
                        .class("text-xs leading-relaxed text-gray-500 dark:text-obsidian-400")
                        .children(
                          "Plan and schedule your own channels, see how posts perform, and work with AI agents.",
                        ),
                    ),
                  PealButton(h, {
                    children: [
                      options.submitting === true
                        ? "Setting up workspace…"
                        : "Continue as a creator",
                    ],
                    className: "mt-auto w-full",
                    disabled: options.submitting === true,
                    onPress: options.onSelectCreator,
                    size: "sm",
                    variant: "primary",
                  }),
                ),
                h.footer
                  .class(
                    "border-t border-gray-100 bg-gray-50 px-5 py-2.5 text-[11px] text-gray-500 dark:border-obsidian-800 dark:bg-obsidian-950/50 dark:text-obsidian-400",
                  )
                  .children("One workspace"),
              ),

            h.section
              .class(
                "flex flex-col justify-between overflow-hidden rounded-2xl border border-gray-200 bg-white transition-colors hover:border-gray-300 dark:border-obsidian-700 dark:bg-obsidian-900 dark:hover:border-obsidian-500",
              )
              .children(
                h.div.class("flex flex-1 flex-col items-start gap-4 p-5").children(
                  h.div
                    .class(
                      "inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#f5f2ff] text-[#6d28d9] dark:bg-[#9278f5]/20 dark:text-[#dcd2ff]",
                    )
                    .children(PealIcon(h, pealIcons.building2, "h-4 w-4")),
                  h.div
                    .class("space-y-1")
                    .children(
                      h.h2
                        .class("text-sm font-medium text-gray-950 dark:text-white")
                        .children("For agencies"),
                      h.p
                        .class("text-xs leading-relaxed text-gray-500 dark:text-obsidian-400")
                        .children(
                          "Run client workspaces with connect links, review links, and unlimited team seats.",
                        ),
                    ),
                  PealButton(h, {
                    children: [
                      options.submitting === true
                        ? "Setting up workspace…"
                        : "Continue as an agency",
                    ],
                    className: "mt-auto w-full",
                    disabled: options.submitting === true,
                    onPress: options.onSelectAgency,
                    size: "sm",
                    variant: "primary",
                  }),
                ),
                h.footer
                  .class(
                    "border-t border-gray-100 bg-gray-50 px-5 py-2.5 text-[11px] text-gray-500 dark:border-obsidian-800 dark:bg-obsidian-950/50 dark:text-obsidian-400",
                  )
                  .children("Several workspaces · Client links"),
              ),
          ),
        ),

        h.footer
          .class("mx-auto flex w-full max-w-lg flex-wrap items-end justify-between gap-4 pt-4")
          .children(
            h.div.class("space-y-2").children(
              options.email.trim().length > 0 &&
                h.p
                  .class("text-xs text-gray-500 dark:text-obsidian-400")
                  .children(
                    "You're signed in as ",
                    h.span
                      .class("font-medium text-gray-900 dark:text-white")
                      .children(options.email),
                  ),
              h.div.class("flex flex-wrap items-center gap-3").children(
                PealButton(h, {
                  children: ["Sign in as a different user"],
                  onPress: options.onSwitchAccount,
                  size: "sm",
                  variant: "secondary",
                }),
                options.onDeleteAccount !== undefined &&
                  h.span.class("border-l border-gray-200 pl-3 dark:border-obsidian-800").children(
                    PealButton(h, {
                      children: ["Delete account"],
                      className:
                        "text-gray-500 hover:text-red-600 dark:text-obsidian-400 dark:hover:text-red-400",
                      onPress: options.onDeleteAccount,
                      size: "sm",
                      variant: "ghost",
                    }),
                  ),
                options.switchAccountNotice &&
                  h.span
                    .class("text-xs text-gray-500 dark:text-obsidian-400")
                    .children("Signing out to switch accounts…"),
              ),
            ),
            h.div.class("relative").children(
              options.helpOpen &&
                h.div
                  .attrs({ "aria-label": "Onboarding help", role: "dialog" })
                  .class(
                    "absolute left-0 bottom-full z-20 mb-2 w-64 rounded-2xl border border-gray-200 bg-white p-4 text-xs shadow-xl sm:left-auto sm:right-0 sm:w-72 dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/60",
                  )
                  .children(
                    h.p
                      .class("font-medium text-gray-950 dark:text-white")
                      .children("Need help getting started?"),
                    h.p
                      .class("mt-1 leading-relaxed text-gray-500 dark:text-obsidian-400")
                      .children(
                        "You can switch between creator and agency workflows or add workspaces anytime from the sidebar switcher.",
                      ),
                    options.isSelfHosted === true &&
                      (options.selectedPlan === undefined ||
                        options.selectedPlan === null ||
                        options.selectedPlan.trim().length === 0) &&
                      h.p
                        .class("mt-2 font-mono text-[11px] text-gray-500 dark:text-obsidian-400")
                        .children("Self-hosted AGPL-3.0 · $0 · Unlimited seats"),
                  ),
              h.button
                .attrs({
                  "aria-expanded": options.helpOpen ? "true" : "false",
                  "aria-label": "Onboarding help",
                  "data-slot": "icon-button",
                  title: "Help",
                  type: "button",
                })
                .class(
                  "inline-flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-xs font-semibold text-gray-500 transition-colors hover:border-gray-400 hover:text-gray-950 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-obsidian-300 dark:hover:text-white cursor-pointer",
                )
                .on("click", options.onToggleHelp)
                .children("?"),
            ),
          ),
      ),

      // Right column: subtle tinted canvas + floating stepper card
      h.aside
        .attr("aria-label", "Onboarding steps")
        .class(
          "hidden lg:flex lg:flex-col lg:justify-center lg:bg-gray-100 lg:p-12 dark:lg:bg-obsidian-900",
        )
        .children(
          h.div
            .class(
              "mx-auto w-full max-w-md rounded-3xl border border-gray-200 bg-white p-8 shadow-sm dark:border-obsidian-800 dark:bg-obsidian-950",
            )
            .children(
              h.h2
                .class("text-lg font-medium text-gray-950 dark:text-white")
                .children("Three steps to your first post"),
              h.p
                .class("mt-1 text-sm text-gray-500 dark:text-obsidian-400")
                .children("The same workspace works from the web, the CLI, the API, and MCP."),
              h.ol.class("mt-6 space-y-4").children(
                onboardingSteps.map((step) =>
                  h.li
                    .key(`step-${step.number}`)
                    .class("flex items-start gap-3.5")
                    .children(
                      h.span
                        .class(
                          step.active
                            ? "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-500 text-xs font-medium text-white"
                            : "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-medium text-gray-500 dark:bg-obsidian-800 dark:text-obsidian-400",
                        )
                        .children(step.number),
                      h.div
                        .class("space-y-0.5")
                        .children(
                          h.p
                            .class(
                              step.active
                                ? "text-sm font-medium text-gray-950 dark:text-white"
                                : "text-sm font-medium text-gray-500 dark:text-obsidian-400",
                            )
                            .children(step.title),
                          h.p
                            .class("text-xs text-gray-500 dark:text-obsidian-400")
                            .children(step.description),
                        ),
                    ),
                ),
              ),
            ),
        ),
    );
