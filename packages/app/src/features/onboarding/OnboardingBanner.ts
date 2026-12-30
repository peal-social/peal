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
      "flex items-center justify-between gap-4 rounded-lg border border-ui-border-base bg-ui-bg-base px-4 py-2.5 shadow-elevation-card-rest txt-compact-small text-ui-fg-subtle",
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
