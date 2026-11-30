import { Effect } from "effect";
import { Atom } from "effect/reactivity";

import { domainRuntime } from "#api/atoms.ts";
import { AuditLogsApi, inWorkspace } from "#api/domain.ts";

// The audit logs model as its screen reads it: a page of the workspace's
// audit log, newest first. A page is read once; reading the first again
// shows what came since.

/** A page's call options: its workspace, and where the previous page ended. */
const pageOptions = (workspaceId: string, after: string, take: number) =>
  after === ""
    ? { ...inWorkspace(workspaceId), take }
    : { ...inWorkspace(workspaceId), after, take };

/** The key of a page: the workspace, then the previous page's cursor. */
export const auditPageKey = (workspaceId: string, after: string | null) =>
  `${workspaceId} ${after ?? ""}`;

/** A page of the workspace's audit log, 50 entries at most. */
export const auditPageAtom = Atom.family((key: string) => {
  const [workspaceId = "", after = ""] = key.split(" ");

  return domainRuntime.atom(
    AuditLogsApi.Client.pipe(
      Effect.flatMap((logs) =>
        logs.List({}, pageOptions(workspaceId, after, 50))
      )
    )
  );
});
