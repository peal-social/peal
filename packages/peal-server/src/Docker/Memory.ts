import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { type AppSettings, Settings } from "./Settings.ts";

/**
 * Each process's share of the server's memory, in percent, beside the
 * reserve: what the system, Docker, the page cache and whatever runs on
 * the server outside the App stack keep (the Uptime stack's monitor and
 * status page and the Servers stack's SSH connector on the sandbox's
 * server). The shares and the reserve sum to 100. A share a stage leaves
 * unused (a service its settings do not run) stays free.
 *
 * The weights come from what the processes held on the sandbox with
 * sixteen models (2026-12-01, 4 GB: each runner about 250 MiB, the Api
 * about 227, Postgres 123, the collector 94), and from production, where
 * the web app's Next server ran out of a 128 MiB heap under a sweep of
 * about forty pages: what holds the models, their data and the pages
 * people load (Postgres, the Api, the runners, the web app) has the most.
 *
 * Alchemy's `Docker.Service` takes no memory limit yet (the App stack's
 * guide), so each process bounds itself to its budget: a Go program by
 * `GOMEMLIMIT` (its collector of garbage works harder as it nears it),
 * Node by the size of its heap (`--max-old-space-size`, the heap being
 * about two thirds of what a process holds), the collector by its
 * `memory_limiter`, Postgres by its buffers and its work memory
 * (`postgresMemorySettings`), and a plain container by Docker's own limit.
 * nginx (the site) and the backups' scheduler have no bound of their own:
 * their share is room kept for them.
 */
export const memoryShares = {
  reserve: 26.5,
  postgres: 18,
  api: 11,
  /** Each runner; the pool runs `runnerReplicas`. */
  runner: 9,
  /** The web app's Next server. */
  web: 7,
  collector: 4,
  /** The docs server (the assistant), where a stage serves its docs so. */
  docsServer: 4,
  /** The blog's Astro server. */
  blog: 4,
  tunnel: 2,
  /** Caddy, in front of a self-hoster's stage (`proxy`). */
  proxy: 1.5,
  mailCatcher: 1.5,
  /** The backups' scheduler (`Backups.ts`): a shell loop, and pgBackRest while a backup runs. */
  backups: 1,
  /** nginx serving the site and the docs as files. */
  site: 1,
  door: 0.5,
} as const;

/** A process of the App stack that holds to a budget. */
export type Budgeted = Exclude<keyof typeof memoryShares, "reserve">;

/**
 * The least each one is given, in MiB, whatever the server: below it the
 * process does not start, or not for long. A server whose memory cannot
 * hold the floors of what its stage runs is refused at plan (`budgetOf`).
 */
export const memoryFloors: Readonly<Record<keyof typeof memoryShares, number>> = {
  reserve: 768,
  postgres: 256,
  api: 256,
  runner: 256,
  web: 192,
  collector: 128,
  docsServer: 128,
  blog: 128,
  tunnel: 64,
  proxy: 64,
  mailCatcher: 64,
  backups: 32,
  site: 32,
  door: 32,
};

/** How many runners the pool runs (`Peal.ts`). */
export const runnerReplicas = 2;

/** What each process may hold on one server, in MiB, and what the reserve keeps. */
export interface Budget {
  /** The server's memory, as its Docker engine reports it. */
  readonly serverMiB: number;
  readonly reserve: number;
  readonly processes: Readonly<Record<Budgeted, number>>;
  /** What the processes the stage runs hold together (each runner counted). */
  readonly stack: number;
}

const budgeted = Object.keys(memoryShares).filter((name): name is Budgeted => name !== "reserve");

/** Whether a stage runs a budgeted process: the ones its settings may leave out, else always. */
export const runs = (settings: AppSettings, name: Budgeted): boolean => {
  switch (name) {
    case "proxy":
      return settings.proxy;
    case "tunnel":
      return settings.tunnel;
    case "mailCatcher":
      return settings.mailCatcher;
    case "door":
      return settings.operatorDoor;
    case "web":
      return settings.web;
    case "site":
      return settings.site || settings.docs === "static";
    case "docsServer":
      return settings.docs === "server";
    case "blog":
      return settings.blog;
    default:
      return true;
  }
};

/** How many of a process the stage runs. */
const countOf = (name: Budgeted): number => (name === "runner" ? runnerReplicas : 1);

/** MiB, as a whole number. */
const mib = (value: number): number => Math.floor(value);

/**
 * Each process's budget on a server of `serverMiB`: its share of it, never
 * under its floor. Where floors lift some above their share and the server
 * then has too little for all, the others give up the difference in
 * proportion to their shares, never under their own floors; a server too
 * small for the floors of what the stage runs, and the reserve's, is
 * refused with what it lacks.
 */
export const budgetOf = (settings: AppSettings, serverMiB: number): Budget => {
  const parts: ReadonlyArray<{ name: keyof typeof memoryShares; count: number }> = [
    { name: "reserve", count: 1 },
    ...budgeted
      .filter((name) => runs(settings, name))
      .map((name) => ({ name, count: countOf(name) })),
  ];
  const floors = parts.reduce((sum, part) => sum + memoryFloors[part.name] * part.count, 0);
  if (floors > serverMiB) {
    throw new Error(
      `The ${settings.kind} stage's server has ${serverMiB} MiB of memory; what the stage runs needs at least ${floors} MiB (the floors in peal-server/Docker/Memory.ts, the reserve's included).`,
    );
  }
  const shareOf = (name: keyof typeof memoryShares): number =>
    (memoryShares[name] / 100) * serverMiB;
  // Those held at their floor; the others share what is left, by weight,
  // scaled down only when the floors took more than the unused shares.
  const atFloor = new Set<keyof typeof memoryShares>();
  let scale = 1;
  for (;;) {
    const held = parts
      .filter((part) => atFloor.has(part.name))
      .reduce((sum, part) => sum + memoryFloors[part.name] * part.count, 0);
    const free = parts.filter((part) => !atFloor.has(part.name));
    const wanted = free.reduce((sum, part) => sum + shareOf(part.name) * part.count, 0);
    scale = wanted === 0 ? 1 : Math.min(1, (serverMiB - held) / wanted);
    const lifted = free.filter((part) => shareOf(part.name) * scale < memoryFloors[part.name]);
    if (lifted.length === 0) break;
    for (const part of lifted) atFloor.add(part.name);
  }
  const running = new Map(
    parts.map((part) => [
      part.name,
      atFloor.has(part.name)
        ? memoryFloors[part.name]
        : Math.max(memoryFloors[part.name], mib(shareOf(part.name) * scale)),
    ]),
  );
  // A process the stage does not run keeps its share, for a caller that
  // asks; it counts in nothing.
  const sizeOf = (name: keyof typeof memoryShares): number =>
    running.get(name) ?? Math.max(memoryFloors[name], mib(shareOf(name)));
  const processes = Object.fromEntries(budgeted.map((name) => [name, sizeOf(name)])) as Record<
    Budgeted,
    number
  >;
  const stack = parts
    .filter((part) => part.name !== "reserve")
    .reduce((sum, part) => sum + sizeOf(part.name) * part.count, 0);
  return { serverMiB, reserve: sizeOf("reserve"), processes, stack };
};

/**
 * The server's memory in MiB, as its Docker engine reports it, which the
 * App stack reads once before it plans (`EngineMemory.ts`) and gives here.
 */
export const ServerMemory = Context.Reference<number | undefined>("peal/Docker/ServerMemory", {
  defaultValue: () => undefined,
});

/** The current stage's budgets on its server. */
export const MemoryBudget = Effect.gen(function* () {
  const settings = yield* Settings;
  const serverMiB = yield* ServerMemory;
  if (serverMiB === undefined) {
    return yield* Effect.die(
      new Error("The App stack reads the server's memory (ServerMemory) before it plans."),
    );
  }
  // A server too small for the floors stops the plan here, with what it lacks.
  return yield* Effect.sync(() => budgetOf(settings, serverMiB));
});

/** A Go program's soft limit, a tenth under its budget for what Go keeps outside its heap. */
export const goMemoryLimit = (
  budget: Budget,
  service: Budgeted,
): Readonly<Record<string, string>> => ({
  GOMEMLIMIT: `${mib(budget.processes[service] * 0.9)}MiB`,
});

/** The processes that run on Node. */
export type NodeProcess = "api" | "runner" | "web" | "docsServer" | "blog";

/** Node's heap, about two thirds of its budget: the rest is its code, buffers and native modules (sharp). */
export const nodeHeapMiB = (budget: Budget, service: NodeProcess): number =>
  mib((budget.processes[service] * 2) / 3);

/** Node's options for a process, as `NODE_OPTIONS` takes them. */
export const nodeMemoryOptions = (budget: Budget, service: NodeProcess): string =>
  `--max-old-space-size=${nodeHeapMiB(budget, service)}`;

/** Docker's byte-suffix form of a budget, for a plain container's `memory`. */
export const dockerMemory = (budget: Budget, service: Budgeted): string =>
  `${budget.processes[service]}m`;

/** Postgres's `max_connections`, its default, which Peal keeps: what `work_mem` is divided by. */
export const postgresConnections = 100;

/**
 * Postgres's memory settings from its budget, in MiB: a quarter in shared
 * buffers; the planner told the cache it may count on is three quarters;
 * a sixteenth (16 MiB at least, 2 GiB at most) for maintenance (a vacuum,
 * an index's build); and what is left shared as work memory by every
 * connection, two sorts or hashes each at once, never under Postgres's
 * own default of 4 MiB.
 */
export const postgresMemorySettings = (budget: Budget): Readonly<Record<string, string>> => {
  const total = budget.processes.postgres;
  const sharedBuffers = mib(total / 4);
  const maintenance = Math.min(2048, Math.max(16, mib(total / 16)));
  const work = Math.max(4, mib((total - sharedBuffers - maintenance) / (2 * postgresConnections)));
  return {
    shared_buffers: `${sharedBuffers}MB`,
    effective_cache_size: `${mib((total * 3) / 4)}MB`,
    maintenance_work_mem: `${maintenance}MB`,
    work_mem: `${work}MB`,
  };
};

/** Those settings as Postgres's command takes them, `-c name=value`, each word free of spaces. */
export const postgresMemoryArguments = (budget: Budget): ReadonlyArray<string> =>
  Object.entries(postgresMemorySettings(budget)).flatMap(([name, value]) => [
    "-c",
    `${name}=${value}`,
  ]);
