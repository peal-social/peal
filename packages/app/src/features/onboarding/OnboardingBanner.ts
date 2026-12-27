import { pealButton } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

interface OnboardingBannerOptions<M> {
  readonly demoMode: boolean;
  readonly onDismissSampleBanner: M;
  readonly onSignIn: M;
}

/** One line that says the content isn't real: the public demo, or the sample week of a new workspace. */
export const onboardingBanner = <M>(h: Html.H<M>, options: OnboardingBannerOptions<M>) =>
  h.div
    .attr("role", "note")
    .class(
      "flex items-center justify-between gap-4 rounded-xl bg-gray-50 py-2 pr-2 pl-4 text-sm text-gray-500 dark:bg-obsidian-800 dark:text-obsidian-300",
    )
    .children(
      h.p.children(
        options.demoMode
          ? "This is a demo. Nothing you do here is published."
          : "These are sample posts. They go away when you dismiss this.",
      ),
      options.demoMode
        ? pealButton(h, {
            children: ["Sign in"],
            onPress: options.onSignIn,
            size: "sm",
            variant: "secondary",
          })
        : pealButton(h, {
            children: ["Dismiss"],
            onPress: options.onDismissSampleBanner,
            size: "sm",
            variant: "secondary",
          }),
    );
