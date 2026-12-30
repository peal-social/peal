import { PlanTier } from "@peal/shared/Pricing";
import {
  pealButton,
  pealInput,
  pealMarkSvg,
  pealSettingsGroup,
  pealSettingsGroupItem,
} from "@peal/ui/app";
import * as Schema from "effect/Schema";
import type { Html } from "effect/ui/html";
import { planDisplayName } from "../settings/WorkspaceSettingsViews.ts";

const isPlanTier = Schema.is(PlanTier);

interface OnboardingWelcomeViewOptions<M> {
  readonly email: string;
  readonly onChangeWorkspaceName?: (value: string) => M;
  readonly onDeleteAccount?: M;
  readonly onSelectAgency: M;
  readonly onSelectCreator: M;
  readonly onSwitchAccount: M;
  readonly selectedPlan?: string | null;
  readonly submitting?: boolean;
  readonly switchAccountNotice: boolean;
  readonly workspaceName?: string;
}

const footerButton = <M>(
  h: Html.H<M>,
  { label, onPress }: { readonly label: string; readonly onPress: M },
) =>
  h.button
    .attr("type", "button")
    .class(
      "tap shrink-0 cursor-pointer rounded-sm transition-fg hover:text-ui-fg-base focus-visible:shadow-borders-focus focus-visible:outline-none",
    )
    .on("click", onPress)
    .children(label);

/** `/onboarding/welcome`: a name for the workspace, then one of two ways to start. */
export const onboardingWelcomeView = <M>(
  h: Html.H<M>,
  options: OnboardingWelcomeViewOptions<M>,
) => {
  const busy = options.submitting === true;
  // The plan comes from the address, so one that isn't sold is left out.
  const planName = isPlanTier(options.selectedPlan) ? planDisplayName[options.selectedPlan] : null;
  const { onChangeWorkspaceName, onDeleteAccount } = options;

  const renderChoice = (choice: {
    readonly description: string;
    readonly label: string;
    readonly onPress: M;
    readonly title: string;
  }) =>
    pealSettingsGroupItem(h, {
      children: [
        pealButton(h, {
          ariaLabel: choice.label,
          children: [busy ? "Setting up…" : "Continue"],
          disabled: busy,
          onPress: choice.onPress,
          size: "sm",
          variant: "secondary",
        }),
      ],
      description: choice.description,
      key: choice.title,
      layout: "inline",
      title: choice.title,
    });

  return h.div.class("flex min-h-dvh flex-col bg-ui-bg-subtle px-4 py-8 text-ui-fg-base").children(
    h.main.class("mx-auto my-auto w-full max-w-lg space-y-6 py-10").children(
      h.div
        .class("space-y-1")
        .children(
          h.span
            .class(
              "mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-ui-button-neutral shadow-buttons-neutral",
            )
            .children(pealMarkSvg(h, { idPrefix: "welcome-mark", size: 28 })),
          h.h1.class("h1-core text-ui-fg-base").children("Welcome to Peal"),
          planName !== null &&
            h.p.class("txt-small text-ui-fg-subtle").children(`Selected plan: ${planName}`),
        ),
      onChangeWorkspaceName !== undefined &&
        pealInput(h, {
          hint: "You can change it later.",
          id: "onboarding-workspace-name",
          label: "Workspace name",
          maxLength: 48,
          onInput: onChangeWorkspaceName,
          placeholder: "My Studio",
          value: options.workspaceName ?? "",
        }),
      pealSettingsGroup(h, {
        children: [
          renderChoice({
            description: "Plan, schedule, and measure your posts",
            label: "Continue as a creator",
            onPress: options.onSelectCreator,
            title: "My own accounts",
          }),
          renderChoice({
            description: "Connect client accounts and send posts for review",
            label: "Continue as an agency",
            onPress: options.onSelectAgency,
            title: "Client accounts",
          }),
        ],
        title: "What will you use it for?",
      }),
    ),
    h.footer
      .class(
        "mx-auto flex w-full max-w-lg flex-wrap items-center gap-x-4 gap-y-2 txt-compact-small text-ui-fg-subtle sm:flex-nowrap",
      )
      .children(
        options.email.trim().length > 0 &&
          h.p.class("mr-auto min-w-0 truncate").children(`Signed in as ${options.email}`),
        footerButton(h, {
          label: options.switchAccountNotice ? "Signing out…" : "Use another account",
          onPress: options.onSwitchAccount,
        }),
        onDeleteAccount !== undefined &&
          footerButton(h, { label: "Delete account", onPress: onDeleteAccount }),
      ),
  );
};
