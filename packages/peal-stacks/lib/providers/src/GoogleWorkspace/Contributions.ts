import * as Contributions from "alchemy/Contributions";

/** What Alchemy's command line loads without a stack: GoogleWorkspace's auth provider. */
export default Contributions.make({
  name: "google-workspace",
  auth: Contributions.lazy(
    () => import("./AuthProvider.ts"),
    (module) => module.GoogleWorkspaceAuth,
  ),
});
