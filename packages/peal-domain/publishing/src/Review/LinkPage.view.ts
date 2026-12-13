import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Link, LinkState, standingOf } from "./Link.aggregate.ts";
import { LinkClosed } from "./LinkClosed.rejection.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";

/**
 * A link as its holder opens it: the post it shows, what it lets them do,
 * and when it ends. The key is the digest of the token, which only a
 * holder knows: it is the credential, so the view takes no session. The
 * server shows the post itself from the `Outgoing` view, once this one
 * answered, and closes the page when the post went out, was cancelled or
 * deleted (`LinkClosed`, as the visitor's commands say it).
 */
export class LinkPage extends Domain.View(
  "LinkPage",
  {
    from: [Link],
    key: Link,
    rejects: [LinkNotFound, LinkClosed],
    state: LinkState,
    initial: { _tag: "Absent" },
    evolve: {
      LinkMade: (_, e) => ({
        _tag: "Open" as const,
        workspaceId: e.workspaceId,
        postId: e.postId,
        access: e.access,
        madeBy: e.madeBy,
        expiresAt: e.expiresAt,
      }),
      LinkRevoked: (s) =>
        s._tag === "Open"
          ? {
              _tag: "Closed" as const,
              workspaceId: s.workspaceId,
              postId: s.postId,
              access: s.access,
              madeBy: s.madeBy,
              reason: "revoked" as const,
            }
          : s,
      LinkExpired: (s) =>
        s._tag === "Open"
          ? {
              _tag: "Closed" as const,
              workspaceId: s.workspaceId,
              postId: s.postId,
              access: s.access,
              madeBy: s.madeBy,
              reason: "expired" as const,
            }
          : s,
      DecidedThroughLink: (s) => s,
    },
  },
  {
    description:
      "A review link as its holder opens it: its post, what it allows, and when it ends.",
  },
) {}

/** A link that works; one never made is not found, one ended says why. */
export const LinkPageLive = LinkPage.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, state) {
      const now = yield* DateTime.now;
      const standing = standingOf(state ?? { _tag: "Absent" }, now);
      if (standing === "absent") return yield* LinkNotFound.make();
      if (standing !== "open") return yield* LinkClosed.make({ reason: standing });
    }),
  ),
);
