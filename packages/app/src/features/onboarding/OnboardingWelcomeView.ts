import { PlanTier } from "@peal/shared/Pricing";
import {
  PealButton,
  PealInput,
  PealMarkSvg,
  PealSettingsGroup,
  PealSettingsGroupItem,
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

/** `/onboarding/welcome`: a name for the workspace, then one of two ways to start. */
export const OnboardingWelcomeView = <M>(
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
    PealSettingsGroupItem(h, {
      children: [
        PealButton(h, {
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

  return h.div
    .class("flex min-h-dvh flex-col bg-white px-4 py-8 dark:bg-obsidian-950 dark:text-white")
    .children(
      PealMarkSvg(h, { idPrefix: "welcome-mark", size: 28 }),
      h.main.class("mx-auto my-auto w-full max-w-lg space-y-8 py-10").children(
        h.div
          .class("space-y-1")
          .children(
            h.h1
              .class("text-2xl font-medium text-gray-950 dark:text-white")
              .children("Welcome to Peal"),
            planName !== null &&
              h.p
                .class("text-sm text-gray-500 dark:text-obsidian-400")
                .children(`Selected plan: ${planName}`),
          ),
        onChangeWorkspaceName !== undefined &&
          PealInput(h, {
            hint: "You can change it later.",
            id: "onboarding-workspace-name",
            label: "Workspace name",
            maxLength: 48,
            onInput: onChangeWorkspaceName,
            placeholder: "My Studio",
            value: options.workspaceName ?? "",
          }),
        PealSettingsGroup(h, {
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
          "mx-auto flex w-full max-w-lg flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-500 dark:text-obsidian-400",
        )
        .children(
          options.email.trim().length > 0 && h.p.children(`Signed in as ${options.email}`),
          PealButton(h, {
            children: [options.switchAccountNotice ? "Signing out…" : "Use another account"],
            onPress: options.onSwitchAccount,
            size: "sm",
            variant: "secondary",
          }),
          onDeleteAccount !== undefined &&
            PealButton(h, {
              children: ["Delete account"],
              onPress: onDeleteAccount,
              size: "sm",
              variant: "ghost",
            }),
        ),
    );
};
