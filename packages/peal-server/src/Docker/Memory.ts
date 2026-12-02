import { type AppSettings, settingsOf } from "./Settings.ts";

/**
 * What each process of the App stack may hold, in MiB, sized from the
 * sandbox's figures with sixteen models (2026-12-01, 4 GB server: each
 * runner about 250, the Api about 227, Postgres 123, the collector 94), so
 * the stack, the uptime monitor beside it and the system fit in 4 GB. The
 * telemetry stores that ran beside them (Tempo, Loki, Prometheus, Grafana:
 * 1 GiB of budget) left with the move to Axiom (2026-12-02); the shares
 * freed are not handed out yet.
 *
 * Alchemy's `Docker.Service` takes no memory limit yet (the App stack's
 * guide), so each process bounds itself: a Go program by `GOMEMLIMIT`
 * (its collector of garbage works harder as it nears it), Node by the size
 * of its heap (`--max-old-space-size`, the heap being about two thirds of
 * what a process holds), the collector by its `memory_limiter`, and a plain
 * container by Docker's own limit.
 */
export const memoryBudget = {
  postgres: 352,
  api: 384,
  /** Each runner; the pool runs two. */
  runner: 320,
  collector: 192,
  tunnel: 128,
  /** Caddy, in front of a self-hoster's stage (`proxy`). */
  proxy: 64,
  mailCatcher: 64,
  door: 32,
  /** The backups' scheduler (`Backups.ts`): a shell loop, and pgBackRest while a backup runs. */
  backups: 32,
  /** The web app's Next server. */
  web: 192,
  /** nginx serving the site and the docs as files. */
  site: 32,
  /** The docs server (the assistant), where a stage serves its docs so. */
  docsServer: 192,
  /** The blog's Astro server. */
  blog: 192,
} as const;

export type Budgeted = keyof typeof memoryBudget;

/** How many runners the pool runs (`Peal.ts`). */
export const runnerReplicas = 2;

/** Whether a stage runs a budgeted process: the ones its settings may leave out, else always. */
const runs = (settings: AppSettings, name: Budgeted): boolean => {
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

/**
 * What a stage's processes may hold together, in MiB: the sandbox's by
 * default, the stage that shares a 4 GB server with the uptime monitor.
 */
export const stackBudget = (settings: AppSettings = settingsOf("sandbox")): number =>
  Object.entries(memoryBudget).reduce(
    (sum, [name, mib]) =>
      runs(settings, name as Budgeted) ? sum + (name === "runner" ? mib * runnerReplicas : mib) : sum,
    0,
  );

/** A Go program's soft limit, a tenth under its budget for what Go keeps outside its heap. */
export const goMemoryLimit = (service: Budgeted): Readonly<Record<string, string>> => ({
  GOMEMLIMIT: `${Math.floor(memoryBudget[service] * 0.9)}MiB`,
});

/** The processes that run on Node. */
export type NodeProcess = "api" | "runner" | "web" | "docsServer" | "blog";

/** Node's heap, about two thirds of its budget: the rest is its code, buffers and native modules (sharp). */
export const nodeHeapMiB = (service: NodeProcess): number => Math.floor((memoryBudget[service] * 2) / 3);

/** Node's options for a process, as `NODE_OPTIONS` takes them. */
export const nodeMemoryOptions = (service: NodeProcess): string => `--max-old-space-size=${nodeHeapMiB(service)}`;

/** Docker's byte-suffix form of a budget, for a plain container's `memory`. */
export const dockerMemory = (service: Budgeted): string => `${memoryBudget[service]}m`;
