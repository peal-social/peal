import { assert, describe, expect, it } from "@effect/vitest";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { memoryOfInfo } from "../src/Docker/EngineMemory.ts";
import {
  budgetOf,
  type Budgeted,
  memoryFloors,
  MemoryBudget,
  memoryShares,
  nodeHeapMiB,
  postgresMemoryArguments,
  runnerReplicas,
  runs,
  ServerMemory,
} from "../src/Docker/Memory.ts";
import { settingsOf } from "../src/Docker/Settings.ts";

// Each process's budget is a share of the memory the stage's server has,
// read from its Docker engine at deploy: nothing is sized for one
// machine. The sandbox's server has 4 GB, production's 32 GB.

const sandbox = settingsOf("sandbox");
const production = settingsOf("production");

/** What a stage's processes hold, and the reserve, together. */
const held = (settings: typeof sandbox, serverMiB: number) => {
  const budget = budgetOf(settings, serverMiB);
  return budget.stack + budget.reserve;
};

describe("the shares", () => {
  it("sum to the whole server with the reserve, each runner counted", () => {
    const total = Object.entries(memoryShares).reduce(
      (sum, [name, share]) => sum + share * (name === "runner" ? runnerReplicas : 1),
      0,
    );
    expect(total).toBe(100);
  });

  it("give each share a floor", () => {
    expect(Object.keys(memoryFloors).toSorted()).toStrictEqual(
      Object.keys(memoryShares).toSorted(),
    );
  });
});

describe("a 4 GB server, the sandbox's", () => {
  const budget = budgetOf(sandbox, 4096);

  it("keeps the stack within three quarters of it, the blog's included, and leaves free what the stage does not run (the docs server)", () => {
    expect(runs(sandbox, "blog")).toBe(true);
    expect(budget.processes.blog).toBe(163);
    expect(budget.stack).toBe(2792);
    expect(budget.stack).toBeLessThanOrEqual(3072);
    expect(held(sandbox, 4096)).toBeLessThan(4096);
    expect(runs(sandbox, "docsServer")).toBe(false);
  });
});

describe("a 32 GB server, production's", () => {
  const budget = budgetOf(production, 32_768);

  it("gives the web app a heap that carries a sweep of its pages", () => {
    expect(nodeHeapMiB(budget, "web")).toBeGreaterThanOrEqual(1024);
  });
});

describe("the floors", () => {
  it("hold each process at its floor on a small server, the others giving up the difference by share", () => {
    const budget = budgetOf(sandbox, 2500);
    for (const name of Object.keys(budget.processes) as Array<Budgeted>) {
      expect(budget.processes[name]).toBeGreaterThanOrEqual(memoryFloors[name]);
    }
    expect(budget.reserve).toBe(memoryFloors.reserve);
    expect(budget.processes.runner).toBe(memoryFloors.runner);
    expect(budget.processes.postgres).toBeGreaterThan(memoryFloors.postgres);
    expect(held(sandbox, 2500)).toBeLessThanOrEqual(2500);
  });

  it("refuse a server too small for the floors of what the stage runs, saying what it needs", () => {
    expect(() => budgetOf(sandbox, 2300)).toThrow(
      "The sandbox stage's server has 2300 MiB of memory; what the stage runs needs at least 2464 MiB",
    );
    expect(() => budgetOf(production, 2048)).toThrow("needs at least 2496 MiB");
  });

  it("fit within any server the floors fit in", () => {
    for (const serverMiB of [2464, 2500, 3000, 6000, 16_384, 65_536]) {
      expect(held(sandbox, serverMiB)).toBeLessThanOrEqual(serverMiB);
    }
    for (const serverMiB of [2496, 3000, 8192, 131_072]) {
      expect(held(production, serverMiB)).toBeLessThanOrEqual(serverMiB);
    }
  });
});

describe("Postgres's command", () => {
  it("takes each setting as one word, free of spaces", () => {
    const words = postgresMemoryArguments(budgetOf(production, 32_768));
    expect(words).toContain("shared_buffers=1474MB");
    for (const word of words) expect(word).not.toMatch(/\s/u);
  });
});

describe("the server's memory", () => {
  it("is read from the engine's MemTotal, in MiB", () => {
    expect(memoryOfInfo("4105793536\n")).toBe(3915);
    expect(memoryOfInfo("")).toBeUndefined();
    expect(memoryOfInfo("null")).toBeUndefined();
  });

  const stack = {
    name: "App",
    stage: "sandbox",
    resources: {},
    bindings: {},
    actions: {},
  } as never;

  it.effect("sizes the stage's budgets once the App stack gives it", () =>
    Effect.gen(function* () {
      const budget = yield* MemoryBudget.pipe(
        Effect.provideService(ServerMemory, 4096),
        Effect.provideService(Stack, stack),
      );
      assert.strictEqual(budget.processes.postgres, 737);
    }),
  );

  it.effect("is refused unread", () =>
    Effect.gen(function* () {
      const exit = yield* MemoryBudget.pipe(Effect.provideService(Stack, stack), Effect.exit);
      assert.isTrue(Exit.hasDies(exit));
    }),
  );
});
