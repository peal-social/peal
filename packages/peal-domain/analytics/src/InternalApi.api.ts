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
 * - the social accounts model's `AccountConnected` for a social account:
 *   `TrackSocialAccount` (`track:<socialAccountId>`), with its claim;
 * - the social accounts model's `AccountDisconnected`: `UntrackSocialAccount`
 *   (`untrack:<socialAccountId>`), its cause mapped (`member` is
 *   `disconnected`);
 * - the workspaces model's erasure: `EraseWorkspace`
 *   (`erase:<workspaceId>`).
 *
 * And publishing's follow-up rules read `PostLikes` through their `Likes`
 * port.
 */
export class InternalApi extends Domain.Api(
  "analytics-internal",
  {
    model: Analytics,
    commands: [
      "TrackPost",
      "UntrackPost",
      "TrackSocialAccount",
      "UntrackSocialAccount",
      "EraseWorkspace",
    ],
    views: [],
    streams: [],
    queries: ["PostLikes"],
  },
  { description: "Analytics as the server reaches it, in process, from the other models' events." },
) {}
