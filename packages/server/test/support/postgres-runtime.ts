import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { AuthServiceLive, SessionLive } from "../../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../../src/config/ServerConfig.ts";
import { OperationalStorePostgres } from "../../src/db/OperationalStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePublishDispatcherMemory,
  PealRuntimePostgres,
} from "../../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../../src/workers/ErasureWorker.ts";

/** Everything a server runs on a database but its workers, with one connection. */
export const buildPostgresRuntime = (databaseUrl: string) => {
  const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 1);
  const base = Layer.mergeAll(
    sqlLayer,
    OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
    MailerMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
  );
  const sessions = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(base), Layer.orDie),
    TokenVaultLive.pipe(Layer.provide(base)),
  );
  const infra = Layer.mergeAll(
    base,
    sessions,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, sessions))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    infra,
    externals,
    PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sqlLayer, externals))),
  );
};
