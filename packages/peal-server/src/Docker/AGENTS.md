# peal-server/src/Docker

App stack runtime & Swarm deployment wiring. `RunnerSettings.ts` binding (`test/StageProcesses.test.ts`), stand-in rejection (`test/StageBindings.test.ts`), `oncePerProcess`/`cronJob` (`test/OncePerProcess.test.ts`), cron registration, no stage branching outside `Settings.ts`, `layerOtlp` encapsulation (`test/ServerInvariants.test.ts`), `MemoryBudget`, `CollectorConfig`, `SteadyBuilds`, and `ImageSettings` are enforced by tests.

## Non-obvious operational traps

- **Never return a stand-in from a `Config` read** (Alchemy binds `Config` onto built processes and nested hosts).
- **Swarm naming & health:** Docker Swarm cannot rename services in place — keep the runner logical ID lowercase `runners` so Effect Cluster shard group stays `alchemy:runners`. Keep the Api Swarm health check on `/api/health` (never `/api/ready`, which would roll back Api without reviving runners).
- **Swarm command arguments:** Never put spaces inside a single command word (Swarm splits on spaces).
- **Build heavy images locally via `ShippedImage`**, never on the server; follow the stale lock takeover protocol (`<lock>.takeover` + re-check holder).
- **Telemetry loggers:** `answering` preserves request fiber loggers — never pass Api start-up loggers to request handlers. Keep `RunnerExporters` excluding gateway `Sent HTTP response`.
- **`ServerPrune.ts`:** Never prune volumes, networks, or containers.
