// Sequentially runs `alchemy plan` across all live Peal stack-stages and
// fails if any stack errors or plans resource changes (unless `--allow-diff`
// is passed). Useful as a zero-diff gate on pure stack refactors.
//
// Usage:
//   bun scripts/stacks-plan.ts [--only=<stack>] [--stage=<stage>] [--allow-diff] [--dry-run]
import { existsSync } from "node:fs";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..");

interface StackTarget {
  readonly dir: string;
  readonly githubToken?: boolean;
  readonly name: string;
  readonly script?: string;
  readonly stage: "peal" | "production" | "sandbox";
  readonly varlock: boolean;
  readonly varlockFilter?: string;
  readonly varlockPath?: string;
  readonly varlockStage?: string;
}

export const liveStackTargets: readonly StackTarget[] = [
  {
    dir: "packages/peal-stacks/global/account",
    name: "account",
    stage: "peal",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/global/github",
    githubToken: true,
    name: "github",
    stage: "peal",
    varlock: false,
  },
  {
    dir: "packages/peal-stacks/global/workspace",
    name: "workspace",
    stage: "peal",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/stages/servers",
    name: "servers",
    stage: "sandbox",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/stages/servers",
    name: "servers",
    stage: "production",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/stages/environment",
    name: "environment",
    stage: "sandbox",
    varlock: false,
  },
  {
    dir: "packages/peal-stacks/stages/environment",
    name: "environment",
    stage: "production",
    varlock: false,
  },
  {
    dir: "packages/peal-stacks/stages/telemetry",
    name: "telemetry",
    stage: "sandbox",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/stages/telemetry",
    name: "telemetry",
    stage: "production",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/stages/sites",
    name: "sites",
    stage: "sandbox",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/stages/sites",
    name: "sites",
    stage: "production",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/stages/app",
    name: "app",
    script: "scripts/sandbox.sh",
    stage: "sandbox",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/stages/app",
    name: "app",
    script: "scripts/production.sh",
    stage: "production",
    varlock: true,
  },
  {
    dir: "packages/peal-stacks/global/uptime",
    name: "uptime",
    stage: "peal",
    varlock: true,
  },
];

const changeLinePattern =
  /^\s*(?:[+~-]\s|↔\s|\[[^\]]+\]\s+(?:INFO:\s+)?(?:Plan:\s+\d+\s+to\s+(?:create|update|replace|delete)|\[[^\]]+\]\s+(?:create|update|replace|delete)\b)|\bPlan\s*·\s*.*\bto\s+(?:create|update|replace|delete)\b)/imu;

export const hasPlannedChanges = (output: string): boolean => {
  const clean = Bun.stripANSI(output);

  if (/\bPlan:\s+no changes\b/iu.test(clean)) {
    return false;
  }

  return clean
    .split("\n")
    .some((line) => changeLinePattern.test(line.trimEnd()));
};

const commandFor = (target: StackTarget): readonly string[] => {
  if (target.script !== undefined) {
    return ["sh", target.script, "plan"];
  }

  const alchemyCmd = [
    "alchemy",
    "plan",
    "--stage",
    target.stage,
    "--profile",
    "peal",
  ];

  if (!target.varlock) {
    return alchemyCmd;
  }

  const varlockCmd = ["varlock", "run", "--inject", "vars"];

  if (target.varlockPath !== undefined) {
    varlockCmd.push("--path", target.varlockPath);
  }

  if (target.varlockFilter !== undefined) {
    varlockCmd.push("--filter", target.varlockFilter);
  }

  return [...varlockCmd, "--", ...alchemyCmd];
};

const flagValue = (name: string): string | undefined =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.slice(name.length + 3);

const resolveGithubToken = (): string | undefined => {
  const existing = process.env["GITHUB_TOKEN"];

  if (existing !== undefined) {
    return existing;
  }

  const gh = Bun.spawnSync(["gh", "auth", "token"], {
    stderr: "pipe",
    stdout: "pipe",
  });

  if (gh.exitCode !== 0) {
    return undefined;
  }

  const token = gh.stdout.toString("utf-8").trim();

  return token === "" ? undefined : token;
};

const envFor = (target: StackTarget, cwd: string) => {
  const binDirs = [path.join(cwd, "node_modules", ".bin")];

  if (target.varlockPath !== undefined) {
    binDirs.push(path.join(cwd, target.varlockPath, "node_modules", ".bin"));
  }

  const baseEnv = {
    ...process.env,
    ALCHEMY_STAGE: target.varlockStage ?? target.stage,
    PATH: [...binDirs, process.env["PATH"] ?? ""].join(":"),
  };

  if (target.githubToken === true) {
    const token = resolveGithubToken();

    if (token !== undefined) {
      return {
        ...baseEnv,
        GITHUB_TOKEN: token,
      };
    }
  }

  return baseEnv;
};

const runTarget = (target: StackTarget, allowDiff: boolean): string | null => {
  const cwd = path.join(repoRoot, target.dir);
  const label = `${target.name}/${target.stage}`;

  if (!existsSync(cwd)) {
    return `${label}: missing directory ${target.dir}`;
  }

  const cmd = commandFor(target);
  process.stdout.write(`\n=== Planning ${label} (${target.dir}) ===\n`);

  const result = Bun.spawnSync([...cmd], {
    cwd,
    env: envFor(target, cwd),
    stderr: "pipe",
    stdout: "pipe",
  });

  const stdout = result.stdout.toString("utf-8");
  const stderr = result.stderr.toString("utf-8");

  if (stdout !== "") {
    process.stdout.write(stdout);
  }

  if (stderr !== "") {
    process.stderr.write(stderr);
  }

  if (result.exitCode !== 0) {
    return `${label}: exited with code ${result.exitCode}`;
  }

  if (!allowDiff && hasPlannedChanges(stdout)) {
    return `${label}: planned resource changes detected`;
  }

  return null;
};

const main = (): void => {
  const only = flagValue("only");
  const stage = flagValue("stage");
  const allowDiff = process.argv.includes("--allow-diff");
  const dryRun = process.argv.includes("--dry-run");

  const targets = liveStackTargets.filter(
    (target) =>
      (only === undefined || target.name === only) &&
      (stage === undefined || target.stage === stage)
  );

  if (targets.length === 0) {
    process.stderr.write(
      `No stack targets matched (--only=${only ?? "*"} --stage=${stage ?? "*"}).\n`
    );
    process.exitCode = 1;

    return;
  }

  const failures: string[] = [];

  for (const target of targets) {
    if (dryRun) {
      const cmd = commandFor(target);
      process.stdout.write(`[dry-run] (${target.dir}) ${cmd.join(" ")}\n`);
      continue;
    }

    const failure = runTarget(target, allowDiff);

    if (failure !== null) {
      failures.push(failure);
    }
  }

  if (failures.length > 0) {
    process.stderr.write(
      `\nstacks-plan failed:\n${failures.map((item) => `  - ${item}`).join("\n")}\n`
    );
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  main();
}
