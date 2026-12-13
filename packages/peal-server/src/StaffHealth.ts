import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import { everyWorkspace } from "peal-domain-social-accounts/Account/Reconnecting.view";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Authenticator } from "./Auth/Authenticator.ts";
import { ClusterHealth } from "./ClusterHealth.ts";
import { Readiness } from "./Health.ts";
import { jobs } from "./Jobs.ts";

// The server's health as staff read it on the console's first page, beside
// publishing's `Due` (`/staff/publishing/Due`): whether it is ready, the
// release it runs, Effect Cluster's runners and the work they have waiting,
// the crons, and the social accounts their workspaces must connect again.
// Ids, counts and times only.

const answer = <T>(status: number, body: T) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

/** The release the server runs: `OTEL_SERVICE_VERSION`, which a stage sets to its release; null when unset. */
const release = Config.option(Config.String("OTEL_SERVICE_VERSION")).pipe(
  Config.map(Option.filter((value) => value.trim() !== "")),
);

/** How many accounts to connect again the page lists; it counts them all. */
export const reconnectingListed = 100;

/**
 * The crons the server runs, by name and expression (UTC): every job of
 * `Jobs.ts`, and the media folder's orphan sweep (`Media/OrphanSweepCron.ts`,
 * where the server has a bucket), whose module the Stack deploys alone.
 */
export const cronsOf = (): ReadonlyArray<{ readonly name: string; readonly cron: string }> => [
  ...Object.entries(jobs).map(([name, definition]) => ({ name, cron: definition.cron })),
  { name: "mediaOrphanSweep", cron: "23 * * * *" },
];

/**
 * `GET /staff/health`: `{ ready, release, checkedAt, cluster, crons,
 * reconnecting }`, for staff in their own session, as every staff read (401
 * or 403 otherwise). `reconnecting` is `{ total, accounts }`, the first
 * `reconnectingListed` accounts to connect again, each with its workspace
 * and platform.
 */
const health = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const authenticator = yield* Authenticator;
  const actor = yield* authenticator
    .authenticate(request.headers, { write: false, staff: true })
    .pipe(Effect.option);
  if (actor._tag === "None") return answer(401, { _tag: "Unauthorized" });
  if (actor.value._tag !== "Staff") return answer(403, { _tag: "StaffOnly" });
  const readiness = yield* Readiness;
  const cluster = yield* ClusterHealth;
  const socialAccounts = yield* SocialAccountsInternalApi.Client;
  const [ready, facts, reconnecting] = yield* Effect.all(
    [
      readiness.ready,
      cluster.read,
      socialAccounts.Reconnecting.get(everyWorkspace, { atLeast: [] }).pipe(Effect.orDie),
    ],
    { concurrency: 3 },
  );

  const waiting = Object.entries(reconnecting?.accounts ?? {});
  const configuredRelease = yield* release.pipe(Effect.orElseSucceed(() => Option.none<string>()));
  const now = yield* DateTime.now;

  return answer(200, {
    ready,
    release: Option.getOrNull(configuredRelease),
    checkedAt: DateTime.formatIso(now),
    cluster: facts,
    crons: cronsOf(),
    reconnecting: {
      total: waiting.length,
      accounts: waiting
        .slice(0, reconnectingListed)
        .map(([socialAccountId, entry]) => ({ socialAccountId, ...entry })),
    },
  });
});

/** The staff's read of the server's health. */
export const StaffHealthRoutes = HttpRouter.addAll([
  HttpRouter.route("GET", "/staff/health", health),
]);
