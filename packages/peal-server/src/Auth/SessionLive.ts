import * as Domain from "@alchemy.run/domain";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session } from "peal-domain-shared/Session.middleware";
import {
  parsePostHogSessionId,
  productSurfaceOf,
  telemetryAttributesOf,
  withCorrelation,
} from "../ProductAnalytics/Correlation.ts";
import { Authenticator } from "./Authenticator.ts";

/** How long the session's verdict on a live read holds before the read is judged again. */
export const liveVerdictMillis = 60_000;

/** What the session reads of an Api: its commands' RPCs, and every RPC it serves. */
export interface ServedApi {
  readonly commands: ReadonlyArray<{ readonly rpc: unknown }>;
  readonly group: { readonly requests: ReadonlyMap<string, unknown> };
}

/**
 * The {@link Session} middleware over Better Auth: the {@link Authenticator}'s
 * verdict on every call, as the {@link CurrentActor}. Every session cookie is
 * read fresh from storage. A call is a read when it is one of the `apis`'
 * views or queries; anything else (a command, or a call of an Api not listed)
 * is judged as a change: a cookie then needs a trusted origin.
 *
 * Also enriches the active Effect span, fiber log annotations, and
 * {@link CurrentCorrelation} with non-PII correlation keys (`peal.workspace_id`,
 * `peal.surface`, and consented `posthog.session_id`) so every downstream
 * domain span, log, and PostHog event shares the same join spine.
 *
 * A live read (`watch`, `events`) is judged once, when its WebSocket
 * connects, and its verdict then holds for {@link liveVerdictMillis}: the
 * read is closed then and the client reconnects from its cursor, through
 * the session again, so a member removed, a role changed, a key revoked or
 * a session ended stops a live read within a minute. Calls are judged on
 * every request, which this changes nothing for.
 */
export const SessionLive = (
  apis: ReadonlyArray<ServedApi>,
  staffApis: ReadonlyArray<ServedApi> = [],
) =>
  Layer.effect(
    Session,
    Effect.gen(function* () {
      const authenticator = yield* Authenticator;

      const commands = new Set<unknown>(
        apis.flatMap((api) => api.commands.map((command) => command.rpc)),
      );
      const reads = new Set<unknown>(
        apis.flatMap((api) => [...api.group.requests.values()].filter((rpc) => !commands.has(rpc))),
      );
      const staffRpcs = new Set<unknown>(
        staffApis.flatMap((api) => [...api.group.requests.values()]),
      );
      return (effect, { headers, rpc }) =>
        Effect.gen(function* () {
          const actor = yield* authenticator.authenticate(headers, {
            write: !reads.has(rpc),
            staff: staffRpcs.has(rpc),
          });
          yield* Domain.setExpiry((yield* Clock.currentTimeMillis) + liveVerdictMillis);
          const sessionId = Option.getOrUndefined(parsePostHogSessionId(headers));
          const transportSurface = Option.getOrUndefined(Headers.get(headers, surfaceHeader));
          const userAgent = Option.getOrUndefined(Headers.get(headers, "user-agent"));
          const hasSessionCookie =
            (actor._tag === "Member" || actor._tag === "Person") && actor.via?._tag === "Session";
          const surface = productSurfaceOf(transportSurface, { hasSessionCookie, userAgent });
          const workspaceId = actor._tag === "Member" ? actor.workspaceId : undefined;
          const telemetryAttrs = telemetryAttributesOf({
            workspaceId,
            surface,
            sessionId,
          });
          if (Object.keys(telemetryAttrs).length > 0) {
            yield* Effect.annotateCurrentSpan(telemetryAttrs);
          }
          return yield* effect.pipe(
            Effect.provideService(CurrentActor, actor),
            withCorrelation({
              ...(workspaceId === undefined ? {} : { workspaceId }),
              ...(sessionId === undefined ? {} : { sessionId }),
              surface,
            }),
            Effect.annotateLogs(telemetryAttrs),
          );
        });
    }),
  );
