import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { syncFallowChurn } from "./fallow-churn.ts";

const tempDirs: string[] = [];

const makeTempRepo = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "peal-fallow-churn-"));
  tempDirs.push(dir);

  const git = (...args: readonly string[]): void => {
    const proc = Bun.spawnSync(["git", ...args], {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_AUTHOR_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
      },
      stderr: "pipe",
      stdout: "pipe",
    });

    if (proc.exitCode !== 0) {
      throw new Error(
        `git ${args.join(" ")} failed: ${proc.stderr.toString()}`
      );
    }
  };

  git("init");
  mkdirSync(path.join(dir, "packages/peal-ui/src"), { recursive: true });
  mkdirSync(path.join(dir, "packages/peal-sdk/src"), { recursive: true });
  mkdirSync(path.join(dir, ".repos/vendor"), { recursive: true });

  writeFileSync(
    path.join(dir, "packages/peal-ui/src/a.ts"),
    "export const a = 1;\n"
  );
  writeFileSync(
    path.join(dir, "packages/peal-sdk/src/gen.ts"),
    "export const g = 1;\n"
  );
  writeFileSync(path.join(dir, ".repos/vendor/v.ts"), "export const v = 1;\n");
  git("add", ".");
  git("commit", "-m", "initial");

  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();

    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("syncFallowChurn", () => {
  it("builds cold churn excluding .repos and peal-sdk, short-circuits up-to-date, and appends incrementally", async () => {
    const dir = makeTempRepo();
    const churnPath = path.join(dir, ".fallow", "churn.json");

    const cold = await syncFallowChurn(churnPath, dir);
    expect(cold).toEqual({ added: 1, mode: "cold", total: 1 });

    const upToDate = await syncFallowChurn(churnPath, dir);
    expect(upToDate).toEqual({ added: 0, mode: "up-to-date", total: 1 });

    mkdirSync(path.join(dir, "scripts"), { recursive: true });
    writeFileSync(path.join(dir, "scripts/b.ts"), "export const b = 2;\n");

    const addProc = Bun.spawnSync(["git", "add", "."], { cwd: dir });
    expect(addProc.exitCode).toBe(0);

    const commitProc = Bun.spawnSync(["git", "commit", "-m", "second"], {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_AUTHOR_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
      },
    });

    expect(commitProc.exitCode).toBe(0);

    const incremental = await syncFallowChurn(churnPath, dir);
    expect(incremental).toEqual({ added: 1, mode: "incremental", total: 2 });
  });
});
