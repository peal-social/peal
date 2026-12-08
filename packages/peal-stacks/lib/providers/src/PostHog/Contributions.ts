import * as Contributions from "alchemy/Contributions";

/** What Alchemy's command line loads without a stack: PostHog's auth provider. */
export default Contributions.make({
  name: "posthog",
  auth: Contributions.lazy(
    () => import("./AuthProvider.ts"),
    (module) => module.PostHogAuth,
  ),
});
