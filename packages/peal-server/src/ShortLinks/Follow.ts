import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { isCountedVisit, type VisitRequest } from "peal-domain-short-links/CountedVisit";
import { locationOf } from "peal-domain-short-links/Destination";
import { InternalApi as ShortLinksInternalApi } from "peal-domain-short-links/InternalApi.api";
import { isShortCode } from "peal-domain-short-links/Link/Link.id";
import { makeEvent, workspaceEnvelope } from "../ProductAnalytics/Catalogue.ts";
import { emitProductEvents } from "../ProductAnalytics/DomainEvents.ts";
import { LinkStanding } from "./LinkStanding.ts";

/** What following a code comes to. */
export type Followed =
  | { readonly _tag: "found"; readonly destination: string }
  | { readonly _tag: "disabled" }
  | { readonly _tag: "unknown" };

const unknown: Followed = { _tag: "unknown" };
const disabled: Followed = { _tag: "disabled" };

/**
 * Where a code leads, counting the visit when it counts: unknown while the
 * part of the post that holds it is not live on its platform, disabled when
 * staff turned it off or its workspace is no longer in good standing. A
 * count that cannot be kept never stops the redirect.
 */
export const follow = Effect.fn("ShortLinks.follow")(function* (code: string, visit: VisitRequest) {
  if (!isShortCode(code)) return unknown;

  const api = yield* ShortLinksInternalApi.Client;
  const standing = yield* LinkStanding;
  // In process, a read fails only on a defect: let it be one, as a database error is today.
  const link = yield* api.Redirect.get(code).pipe(Effect.orDie);

  if (link === null || link._tag === "Unknown") return unknown;
  // Not live on its platform (yet, or any more): as if there were none.
  if (!(yield* standing.isLive(link.targetId, link.part))) return unknown;
  if (link._tag === "Disabled" || !(yield* standing.isWorkspaceActive(link.workspaceId)))
    return disabled;

  if (isCountedVisit(visit)) {
    const now = yield* DateTime.now;
    yield* api
      .RecordClick({ code, day: calendarDayOf(now) })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not count a short link's visit", cause),
        ),
      );
    // Strictly workspace-attributed count: never carries visitor IP, UA, session, or destination URL.
    yield* emitProductEvents([
      makeEvent(
        "short_link_clicked",
        workspaceEnvelope({ workspaceId: link.workspaceId, surface: "internal" }),
        {},
      ),
    ]);
  }

  const location = locationOf(link.destination);
  if (Option.isNone(location)) {
    yield* Effect.logWarning("A short link's destination cannot be written in a redirect");
    return unknown;
  }

  return { _tag: "found", destination: location.value } satisfies Followed;
});
