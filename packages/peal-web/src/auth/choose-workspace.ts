import { setActiveWorkspace } from "#auth/active-workspace.ts";
import type { SetActiveAnswer } from "#auth/active-workspace.ts";
import { reportBrowserError } from "#errors/browser.ts";

export type { SetActiveAnswer } from "#auth/active-workspace.ts";

/**
 * Makes a function that sets the workspace a person opens as their
 * session's active one, the one `/` opens next (`activeWorkspaceId` on
 * the session). The request starts at once and nothing waits for it: a
 * failure is only reported, and the page opens all the same.
 */
export const makeChooseWorkspace =
  ({
    report,
    setActive,
  }: {
    readonly report: (cause: unknown) => void;
    readonly setActive: (workspaceId: string) => Promise<SetActiveAnswer>;
  }) =>
  async (workspaceId: string): Promise<void> => {
    try {
      const { error } = await setActive(workspaceId);

      if (error !== null) {
        report(
          new Error(
            `Setting the active workspace answered ${String(error.status)} ${error.code ?? ""}`.trimEnd(),
          ),
        );
      }
    } catch (error) {
      report(error);
    }
  };

const chooseActiveWorkspace = makeChooseWorkspace({
  report: (cause) => {
    reportBrowserError(cause, "unhandledRejection");
  },
  setActive: setActiveWorkspace,
});

/**
 * Makes `workspaceId` the session's active workspace, for a link that opens
 * it: the request goes on while the link does.
 */
export const chooseWorkspace = (workspaceId: string): void => {
  void chooseActiveWorkspace(workspaceId);
};
