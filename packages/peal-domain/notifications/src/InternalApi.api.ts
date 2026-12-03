import * as Domain from "@alchemy.run/domain";
import { Notifications } from "./Notifications.model.ts";

/**
 * What the server and the other models reach, in process only: other
 * models' policies issue and resolve notices; the server's unsubscribe link
 * stops a digest and its account hook starts a welcome; the access model's
 * closures forget a person and erase a workspace. None of it has
 * middleware, so it must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "notifications-internal",
  {
    model: Notifications,
    commands: [
      "IssueNotice",
      "ResolveNotice",
      "StopDigest",
      "StartWelcome",
      "ForgetPerson",
      "EraseWorkspace",
    ],
    views: [],
    streams: [],
    queries: [],
  },
  {
    description:
      "Notices as other models issue and resolve them, and the server's digest, welcome and erasure calls.",
  },
) {}
