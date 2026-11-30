import * as Domain from "@alchemy.run/domain";
import { Analytics } from "./Analytics.model.ts";

/**
 * What the server sends, in process only, from the other models' events,
 * each with a command id derived from the event so it applies once:
 *
 * - publishing's `CallEnded` with a `Live` outcome: `TrackPost`
 *   (`track:<targetId>`), stories left out;
 * - publishing's settled removal of a live post: `UntrackPost`
 *   (`removed:<targetId>`);
 * - the accounts model's `AccountConnected` for a social account:
 *   `TrackAccount` (`track:<accountId>`), with its claim;
 * - the accounts model's `AccountDisconnected`: `UntrackAccount`
 *   (`untrack:<accountId>`), its cause mapped (`member` is
 *   `disconnected`);
 * - the workspaces model's erasure: `EraseWorkspace`
 *   (`erase:<workspaceId>`).
 */
export class InternalApi extends Domain.Api(
  "analytics-internal",
  {
    model: Analytics,
    commands: ["TrackPost", "UntrackPost", "TrackAccount", "UntrackAccount", "EraseWorkspace"],
    views: [],
    streams: [],
    queries: [],
  },
  { description: "Analytics as the server reaches it, in process, from the other models' events." },
) {}
