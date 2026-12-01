# Docker

What the App stack deploys of the server: the stage's settings, Postgres,
the cluster's runners, the Api service, the crons and the runtime image.
The stack itself is `packages/peal-stacks/app` ([its guide](../../../peal-stacks/app/AGENTS.md)).

- A stage's differences live in its record in `Settings.ts`, read by one
  code path: never `if (stage === …)` elsewhere. The records hold nothing
  secret and no server's address; a secret is a `Config` read at deploy.
- A setting the server reads reaches a runner only when it is bound: put it
  in the stage's record (`serverEnvironment`) or in `optionalSettings` in
  `RunnerSettings.ts`.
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
  (`Media/FileProbe.ts`) and installed in `images/runtime.Dockerfile`, for
  each architecture, at the version `package.json` pins:
  `test/Runtime.test.ts` fails while they part.
- The Api's swarm health check reads `/api/health`, never `/api/ready`: a
  failing readiness would roll the Api back, which cannot bring a runner up.
