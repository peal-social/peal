# Docker

App stack server deployment: stage settings, Postgres, runners, Api, crons and
runtime image (stack guide: [`packages/peal-stacks/app/AGENTS.md`](../../../peal-stacks/app/AGENTS.md)).

- Put stage differences in `Settings.ts` (never `if (stage === …)` elsewhere);
  keep secrets and hostnames out of stage records (read secrets via `Config`).
- Bind every env var the server reads in `Settings.ts` (`serverEnvironment`) or
  `optionalSettings` in `RunnerSettings.ts` (`bindServerSettings`);
  `test/StageProcesses.test.ts` fails on unbound settings.
- Internal Peal secrets belong in `stageSecrets` (`StageSecrets.ts`;
  `localSecrets` on dev stages). During deploy builds, public-address checks
  use `whileDeploying` / `secretOrStandIn` (`src/DeployStandIns.ts`). Never
  return a stand-in from a `Config` read: Alchemy binds `Config` values onto
  built processes and nested hosts, and `bindServerSettings` dies on stand-ins
  (`test/StageBindings.test.ts`).
- Build app images locally via `ShippedImage` (`ShippedImage.ts`), comparing
  source-hash tag and build settings—never build heavy images on the server
  (exceptions: Alchemy's Api/runner bundles and runtime/Postgres/config/door
  images). Serialize image loads and `ServerPrune` per Docker context with
  `EngineLock.ts`; stale lock removal must hold `<lock>.takeover` and re-check
  the lock holder.
- Postgres backups live in `Backups.ts` / `BackupSettings` (`Postgres.ts`).
  Swarm joins service commands with spaces on update: no word may contain a
  space.
- Memory budgets (`Memory.ts`, `EngineMemory.ts`) derive from `docker info`
  `MemTotal` (`ServerMemory`, never hardcoded per stage). Shares plus reserve
  sum to 100 with floors (undersized servers fail at plan). New processes read
  `MemoryBudget` (Node heap 2/3, Go `GOMEMLIMIT` 9/10, collector
  `memory_limiter` 4/5, `postgresMemorySettings`, container limit).
- Swarm services use `ServiceNames.ts` (`app-peal-api`, `app-peal-runner` plus
  stage suffix). Docker cannot rename services in place; keep the pool's
  logical id lowercase `runners` so Effect Cluster's shard group stays
  `alchemy:runners`.
- Build models via `oncePerProcess` (`OncePerProcess.ts`) as `Peal.ts` does,
  and run crons (`Crons/<Name>.ts`) via `cronJob` so they borrow that build
  instead of hosting models twice (`test/OncePerProcess.test.ts`). Register new
  crons in `Crons.ts` (`deployCrons`) and `src/Jobs.ts` (`LocalJobs`).
- Alchemy's runner bundler takes no externals: import native modules (`sharp`)
  through a variable (`Media/FileProbe.ts`) and pin them in
  `packages/peal-docker/runtime.Dockerfile` per architecture
  (`test/Runtime.test.ts`).
- Pass `steadyBuild()` (`SteadyBuild.ts`) on every image build and provide
  `SteadyBuilds` to the App stack so BuildKit omits provenance attestations and
  cache hits keep image IDs; shipped images compare content, not ID. Server
  deploys end with `ServerPrune.ts` (prunes old stage tags, excess build cache
  and untagged unused images; never volumes, networks or containers).
- Wrap the App stack program in `withoutImageSettings` (`ImageSettings.ts`) so
  runtime-image vars (`NODE_ENV`) are never read from the deploying machine and
  bound wrapped over the image's plain values.
- Keep `RunnerExporters` (`exportingRootLines` in `src/Telemetry.ts`) so runner
  root/Effect Cluster logs reach OTLP (excluding gateway `Sent HTTP response`).
- `answering` (`Answers.ts`) preserves each request fiber's telemetry loggers
  and adds stdout JSON; never give requests the Api start-up context/loggers.
- The collector runs only when `sendsAnywhere` (`CollectorConfig.ts`) is true,
  exposed via `CollectorRuns` (`src/Telemetry.ts`). Every exporting process
  must use `ExportToCollector`, never `layerOtlp` directly.
- Api's Swarm health check targets `/api/health`, never `/api/ready` (failing
  readiness would roll back the Api without reviving runners).
