# Docker

What the App stack deploys of the server: the stage's settings, Postgres,
the cluster's runners, the Api service, the crons and the runtime image.
The stack itself is `packages/peal-stacks/app` ([its guide](../../../peal-stacks/app/AGENTS.md)).

- A stage's differences live in its record in `Settings.ts`, read by one
  code path: never `if (stage === …)` elsewhere. The records hold nothing
  secret and no server's address; a secret is a `Config` read at deploy.
- A setting the server reads reaches a runner, or the Api, only when it
  is bound: put it in the stage's record (`serverEnvironment`) or in
  `optionalSettings` in `RunnerSettings.ts`, which binds them onto both
  (`bindServerSettings`). `test/StageProcesses.test.ts` fails while the
  server's code names a setting neither binds.
- A secret that is Peal's own, which no outside service issues, joins
  `stageSecrets` (`StageSecrets.ts`): a server's stage generates it once
  in the stack's state and binds it onto the Api and every runner, and a
  developer's stage derives one in `localSecrets`. Never ask the operator
  for one. While a deploy builds the Api or a cron, the checks that
  refuse a public address without its secret read a stand-in of its own
  form (`whileDeploying`, through `secretOrStandIn` in
  `src/DeployStandIns.ts`), since the generated value is known only once
  applied: a server's stage deploys with only outside services'
  credentials in its file. A stand-in is public, so it is never a source
  of `Config`: Alchemy binds every value a `Config` read returns onto the
  process being built and onto any process declared inside it (the
  models' object host, whose bindings reach the runners' pool), and
  `bindServerSettings` dies on a stand-in it reads.
  `test/StageBindings.test.ts` plans the Api and a cron as Alchemy builds
  them and checks each generated secret bound everywhere is the generated
  one.
- No image is built on a server. An image a stage runs is a
  `ShippedImage` (`ShippedImage.ts`): built on the deploying machine for
  the server's platform, then loaded into the server's engine, by one
  `Command.Exec` whose plan compares the image's tag (a hash of its
  sources) and its build's settings, never a rebuild's id: a
  `Docker.Image` there took a second deploy to settle after each commit,
  its plan's rebuild giving the web app's image a new id. Its load, and
  `ServerPrune`, hold the deploying machine's lock on the server's
  Docker context (`EngineLock.ts`): one at a time into one engine, since
  two big loads sent together over production's tunnel broke
  (2026-12-01). A waiter removes a dead holder's lock only while it
  holds `<lock>.takeover`, and only if the lock still names that holder:
  otherwise it could remove a lock another deploy had just taken.
  `test/EngineLock.test.ts` makes each interleaving happen: a holder
  handing the lock on between the waiter's read and its check (caught by
  the second read), and two waiters reaching the removal together (caught
  by the takeover folder). The
  exceptions are the small ones Alchemy builds on the service's own
  engine (the Api's and the runners' bundles over the runtime image) and
  the runtime, Postgres, configuration and door images, which compile
  nothing.
- Postgres archives its log and its scheduler backs it up (`Backups.ts`,
  `BackupSettings` in `Postgres.ts`). A swarm service's command is joined
  with spaces on an update: none of its words may hold a space.
- Each process holds to its share of the server's memory (`Memory.ts`):
  a percentage of what the stage's Docker engine reports (`docker info`'s
  `MemTotal`, `EngineMemory.ts`), which the App stack reads once before it
  plans and gives as `ServerMemory`, never a figure per stage or per
  machine. The shares and the reserve (the system, the page cache, what
  runs beside the stack) sum to 100; each has a floor, and a server too
  small for the floors of what its stage runs is refused at plan. A new
  service or process gets a share and a floor there, others giving up
  theirs, and reads its budget through `MemoryBudget`: Node's heap is two
  thirds of it, Go's `GOMEMLIMIT` nine tenths, the collector's
  `memory_limiter` four fifths, Postgres's buffers and work memory come
  from its share (`postgresMemorySettings`), a plain container takes it as
  Docker's limit. A changed server changes the budgets at the next deploy,
  which restarts Postgres and rebuilds the runners' image (their heap is
  in it).
- The Api's and the runners' swarm services are named for what they run
  (`ServiceNames.ts`): `app-peal-api` and `app-peal-runner` on Peal's
  servers, with the stage's name after them on any other. The runners'
  name is also their gateway's address and their peers' lookup, so the
  pool takes it at run time too. Docker cannot rename a service in place,
  and `@alchemy.run/docker`'s `Service` diff plans a rename as an update
  when props carry outputs, so moving to those names gave both services
  new logical ids (`Api` and `runners`), creating the new services beside
  the old ones and deleting the old after; the pool's id stays lowercase
  `runners` so Effect Cluster's shard group stays `alchemy:runners`.
- A runner builds each module it loads apart. Build the models through
  `oncePerProcess` (`OncePerProcess.ts`), as `Peal.ts`'s default export
  does; a cron module (`Crons/<Name>.ts`, one per cron, its `main` the
  module whose default export it is) runs its job with `cronJob`, which
  borrows that build. A cron that built `hostPeal` itself would host the
  models a second time and release them under their entities
  (`test/OncePerProcess.test.ts`).
- A new cron joins `Crons.ts` (`deployCrons`), which the App stack yields,
  and `src/Jobs.ts`, whose `LocalJobs` runs it in the local entry.
- The runners run a bundle, and Alchemy's runner bundler takes no external
  module. A native module (sharp) is imported by a name held in a variable
  (`Media/FileProbe.ts`) and installed in `packages/peal-docker/runtime.Dockerfile`, for
  each architecture, at the version `package.json` pins:
  `test/Runtime.test.ts` fails while they part.
- Every image a stage builds takes `steadyBuild()` in its build options
  (`SteadyBuild.ts`): without BuildKit's provenance attestation, a cache
  hit keeps the image's id, so a deploy that changed nothing updates no
  image and sends none to the server again. A shipped image is sent only
  when the server's copy differs in content (layers and configuration),
  never by id. The builds whose options Peal does not write (Alchemy's
  runner image, the Api's bundle) get the same through `SteadyBuilds`,
  given with the App stack's providers: without it every plan showed
  `RunnersRunnerImage` and `RunnersPool` to update. A server's deploy ends
  with `ServerPrune` (`ServerPrune.ts`): the old tags of the stage's own
  repositories (all but the two newest and those a service or a container
  names), then the build cache past `keptBuildCache` (BuildKit counts only
  the cache no image holds, so the old tags go first), then the images no
  tag names and no container uses; never volumes, networks or containers.
- A runner's bootstrap and what it builds at its root (Effect Cluster,
  the gateway) log with the console logger alone. `RunnerExporters` adds
  the process's exporting loggers to that set (`exportingRootLines` in
  `src/Telemetry.ts`), but for the gateway's `Sent HTTP response` line per
  call; never drop it, or the runner's own lines and Effect Cluster's
  warnings stay on `docker service logs` and out of the stage's logs at
  Axiom.
- A setting the runtime image sets (`NODE_ENV`, `ImageSettings.ts`) is
  never read from the deploying machine (`withoutImageSettings`, around
  the App stack's program): a read at deploy would bind it, wrapped, over
  the image's plain value, which libraries read from `process.env`.
- The Api's bootstrap runs the server under the process's telemetry, built
  after the Api's start-up: a request's fiber has the OTLP logger and
  tracer, its start-up does not. `answering` (`Answers.ts`) keeps each
  request's own loggers and adds a JSON line on stdout; never give a
  request the start-up's loggers or context, or its lines stop reaching
  the collector and the log monitors (`answered`, the 5xx one) go blind.
- The collector runs only where the stage has somewhere to send (Axiom's
  datasets, an operator's endpoint: `sendsAnywhere` in
  `CollectorConfig.ts`); the stack keeps no telemetry store of its own.
  The App stack says so in `CollectorRuns` (`src/Telemetry.ts`), which
  every exporter reads at deploy: `ExportToCollector` (the Api and the
  runners) binds the collector's address only where it runs, and the
  backups' scheduler reports to it only there. A new process that exports
  goes through `ExportToCollector`, never `layerOtlp` to the collector
  directly, or a stage without one logs a failed export forever.
- The Api's swarm health check reads `/api/health`, never `/api/ready`: a
  failing readiness would roll the Api back, which cannot bring a runner up.
