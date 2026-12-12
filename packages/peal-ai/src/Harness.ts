import * as AI from "@alchemy.run/ai";
import * as Pi from "@alchemy.run/pi";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Writer } from "./Models.ts";

/**
 * Where the sessions' conversations are kept: a SQLite file when
 * `PEAL_AI_SESSIONS_FILE` names one (a volume the server's process owns
 * alone), else this process's memory, gone when it stops.
 *
 * Not on Effect Cluster: `@alchemy.run/ai` hosts a process's sessions on
 * cluster entities (`AICluster.ProcessSessions`), but neither of its
 * harnesses keeps a conversation in an entity's storage yet, and a file
 * would stay on the runner that wrote it while the entity's shard moves.
 * The sessions therefore run in the server's own process, behind the same
 * Layer a cluster host would take.
 */
export const SessionStorage = Config.String("PEAL_AI_SESSIONS_FILE").pipe(
  Config.option,
  Effect.map((file) =>
    Option.isSome(file) && file.value !== "" ? Pi.SqliteFileStorage(file.value) : Pi.MemoryStorage,
  ),
  Layer.unwrap,
);

/**
 * The harness every Peal process runs on: Pi, with its conversations in
 * {@link SessionStorage}, on the `Writer` unless a session is started on
 * another model. Requires the `Writer`'s Layer, which says which LLM
 * answers (the server's `Rounds`, which counts each round).
 */
export const HarnessLive = Layer.mergeAll(Pi.HarnessLive, AI.DefaultModel(Writer)).pipe(
  Layer.provide(SessionStorage),
);

/** The same harness with its conversations in memory, whatever the settings: for tests. */
export const MemoryHarness = Layer.mergeAll(Pi.HarnessLive, AI.DefaultModel(Writer)).pipe(
  Layer.provide(Pi.MemoryStorage),
);
