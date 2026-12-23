// Runs the shell steps of the GitHub workflows with stand-in commands, so what
// they publish, push or refuse is checked without GitHub or a deployment.
import { describe, expect, it } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { Glob } from "bun";
import { Schema } from "effect";

import { REPO_ROOT } from "../src/lib/repo.ts";

const StepSchema = Schema.Struct({
  env: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  name: Schema.optional(Schema.String),
  run: Schema.optional(Schema.String),
  uses: Schema.optional(Schema.String),
  with: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});

const decodeWorkflow = Schema.decodeUnknownSync(
  Schema.Struct({
    jobs: Schema.Record(
      Schema.String,
      Schema.Struct({
        permissions: Schema.optional(
          Schema.Record(Schema.String, Schema.String)
        ),
        steps: Schema.Array(StepSchema),
      })
    ),
  })
);

const decodeAction = Schema.decodeUnknownSync(
  Schema.Struct({ runs: Schema.Struct({ steps: Schema.Array(StepSchema) }) })
);

const readRepoFile = (file: string): string =>
  readFileSync(path.join(REPO_ROOT, file), "utf-8");

const jobOf = (workflow: string, job: string) => {
  const { jobs } = decodeWorkflow(
    Bun.YAML.parse(readRepoFile(`.github/workflows/${workflow}`))
  );

  const found = jobs[job];

  if (found === undefined) {
    throw new Error(`${workflow} has no job ${job}`);
  }

  return found;
};

const scriptOf = (workflow: string, job: string, step: string): string => {
  const script = jobOf(workflow, job).steps.find(
    ({ name }) => name?.startsWith(step) === true
  )?.run;

  if (script === undefined) {
    throw new Error(`${workflow} ${job} has no step ${step}`);
  }

  return script;
};

const withTempDir = <A>(use: (dir: string) => A): A => {
  const dir = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "peal-workflow-"))
  );

  try {
    return use(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

/** Runs a step the way the runner does, with `stubs` found before the real commands. */
const runStep = (input: {
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly script: string;
  readonly stubs: Record<string, string>;
  readonly temp: string;
}) => {
  const bin = path.join(input.temp, "bin");
  const output = path.join(input.temp, "output");
  const summary = path.join(input.temp, "summary.md");
  mkdirSync(bin, { recursive: true });
  writeFileSync(output, "");
  writeFileSync(summary, "");

  for (const [name, body] of Object.entries(input.stubs)) {
    writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  }

  const result = Bun.spawnSync(["bash", "-e", "-c", input.script], {
    cwd: input.cwd,
    env: {
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      HOME: input.temp,
      PATH: `${bin}:${process.env["PATH"] ?? ""}`,
      RUNNER_TEMP: input.temp,
      ...input.env,
    },
    stderr: "pipe",
    stdout: "pipe",
  });

  return {
    exitCode: result.exitCode,
    log: `${result.stdout.toString()}${result.stderr.toString()}`,
    output: readFileSync(output, "utf-8"),
    summary: readFileSync(summary, "utf-8"),
  };
};

const digestOf = (character: string) => `sha256:${character.repeat(64)}`;

const PROPERTY_VALUE = "https://hooks.peal.example/synthetic-credential";

/** `bun run plan:<stack>`: an update whose properties hold a credential. */
const PLAN_STUB = `cat <<'PLAN'
[12:00:00.000] INFO: Plan: 1 to update, 1 to delete
[12:00:00.000] INFO: [TelegramAlertNotifier] update
[12:00:00.000] INFO:   properties:
[12:00:00.000] INFO:     url: ${PROPERTY_VALUE}
[12:00:00.000] INFO: [OldMonitor] delete
PLAN
printf '%s\\n' "$*" >> "$RUNNER_TEMP/bun-arguments"`;

const PLAN_ENV = {
  AXIOM_TELEGRAM_BOT_TOKEN: "synthetic-bot",
  AXIOM_TELEGRAM_CHAT_ID: "-1000000000001",
  AXIOM_TOKEN: "synthetic-axiom",
  CLOUDFLARE_ACCOUNT_ID: "synthetic-account",
  CLOUDFLARE_API_TOKEN: "synthetic-token",
};

describe("published plans", () => {
  it("lists resource actions and no property values in the pull request comment", () => {
    withTempDir((temp) => {
      const { exitCode, summary } = runStep({
        cwd: REPO_ROOT,
        env: {
          ...PLAN_ENV,
          EVENT_NAME: "workflow_dispatch",
          HEAD_SHA: "0123456789abcdef0123456789abcdef01234567",
          INPUT_STACK: "telemetry",
          INPUT_STAGE: "prod",
          REPO: "peal-social/peal",
          RUN_ID: "1",
        },
        script: scriptOf(
          "stacks-plan.yml",
          "plan",
          "Run read-only Alchemy plans"
        ),
        stubs: { bun: PLAN_STUB, curl: "exit 1" },
        temp,
      });

      const comment = readFileSync(path.join(temp, "plan-comment.md"), "utf-8");

      expect(exitCode).toBe(0);

      for (const published of [comment, summary]) {
        expect(published).toContain("Plan: 1 to update, 1 to delete");
        expect(published).toContain("[TelegramAlertNotifier] update");
        expect(published).toContain("Destructive");
        expect(published).not.toContain("synthetic-credential");
      }

      // Workflow logs of a public repository are public too.
      expect(
        readFileSync(path.join(temp, "bun-arguments"), "utf-8")
      ).not.toContain("--detailed");
    });
  });

  it("lists resource actions and no property values in the deployment summary", () => {
    withTempDir((temp) => {
      const { exitCode, summary } = runStep({
        cwd: REPO_ROOT,
        env: {
          ...PLAN_ENV,
          PLAN_STAGE: "prod",
          STACK: "telemetry",
          TARGET: "production",
        },
        script: scriptOf("deploy.yml", "plan", "Run Alchemy plan"),
        stubs: { bun: PLAN_STUB },
        temp,
      });

      expect(exitCode).toBe(0);
      expect(summary).toContain("[OldMonitor] delete");
      expect(summary).not.toContain("synthetic-credential");
    });
  });

  it("never asks Alchemy for property values in a workflow", () => {
    const detailedPlans = [
      ...new Glob(".github/workflows/*.yml").scanSync({
        cwd: REPO_ROOT,
        dot: true,
      }),
    ].filter((file) => /bun run .*plan:.*--detailed/u.test(readRepoFile(file)));

    expect(detailedPlans).toStrictEqual([]);
  });
});

describe("release tags", () => {
  const verifyOnMain = "./.github/actions/verify-on-main";

  it("continues only when the commit is part of main", () => {
    const script = decodeAction(
      Bun.YAML.parse(readRepoFile(".github/actions/verify-on-main/action.yml"))
    ).runs.steps[0]?.run;

    const exitCodeFor = (status: string) =>
      withTempDir(
        (temp) =>
          runStep({
            cwd: temp,
            env: {
              GITHUB_REF: "refs/tags/v9.9.9",
              GITHUB_REPOSITORY: "peal-social/peal",
              GITHUB_SHA: "1111111111111111111111111111111111111111",
            },
            script: script ?? "exit 0",
            stubs: {
              gh: `case "$2" in
  */git/ref/heads/main) echo 2222222222222222222222222222222222222222 ;;
  */compare/2222222222222222222222222222222222222222...1111111111111111111111111111111111111111*) ${status} ;;
  *) exit 1 ;;
esac`,
            },
            temp,
          }).exitCode
      );

    expect(exitCodeFor("echo identical")).toBe(0);
    expect(exitCodeFor("echo behind")).toBe(0);
    expect(exitCodeFor("echo ahead")).toBe(1);
    expect(exitCodeFor("echo diverged")).toBe(1);
    expect(exitCodeFor("echo ''")).toBe(1);
    expect(exitCodeFor("exit 1")).toBe(1);
  });

  it("checks the commit first in every job a release tag starts with credentials", () => {
    for (const [workflow, job] of [
      ["app-images.yml", "build"],
      ["deploy.yml", "plan"],
      ["fern-sdks.yml", "generate-sdks"],
      ["release.yml", "publish-packages"],
    ] as const) {
      const steps = jobOf(workflow, job).steps.map(({ uses }) => uses ?? "run");

      expect(steps[0]).toStartWith("actions/checkout@");
      expect(steps[1]).toBe(verifyOnMain);
    }
  });

  it("builds a published image without a layer cache", () => {
    const script = scriptOf("app-images.yml", "build", "Build and push native");

    const buildArguments = (ref: string) =>
      withTempDir((temp) => {
        runStep({
          cwd: temp,
          env: {
            ARCH: "arm64",
            GITHUB_REF: ref,
            GIT_REF: ref,
            GIT_REF_NAME: path.basename(ref),
            GIT_SHA: "1111111111111111111111111111111111111111",
            PLATFORM: "linux/arm64",
          },
          script,
          stubs: {
            docker: `printf '%s\\n' "$*" >> "$RUNNER_TEMP/docker"
echo '{"containerimage.digest":"sha256:${"a".repeat(64)}"}' > "$RUNNER_TEMP/image.json"`,
          },
          temp,
        });

        return readFileSync(path.join(temp, "docker"), "utf-8");
      });

    for (const ref of ["refs/heads/main", "refs/tags/v1.2.3"]) {
      expect(buildArguments(ref)).toContain("--no-cache");
      expect(buildArguments(ref)).not.toContain("--cache-from");
    }
  });

  it("signs only the two images its own build jobs pushed", () => {
    const merge = (publishedAmd64: string) =>
      withTempDir((temp) => {
        const run = runStep({
          cwd: temp,
          env: {
            DIGEST_AMD64: digestOf("a"),
            DIGEST_ARM64: digestOf("b"),
            EVENT_NAME: "push",
            GIT_REF: "refs/heads/main",
            GIT_REF_NAME: "main",
            GIT_SHA: "1".repeat(40),
          },
          script: scriptOf("app-images.yml", "merge", "Create multi-arch"),
          stubs: {
            docker: `case "$*" in
  *"imagetools create"*) printf '%s' "$*" > "$RUNNER_TEMP/create" ;;
  *"--raw"*${digestOf("a")}) echo '{"manifests":[{"digest":"amd64-image"}]}' ;;
  *"--raw"*${digestOf("b")}) echo '{"manifests":[{"digest":"arm64-image"}]}' ;;
  *"--raw"*${digestOf("c")}) echo '{"manifests":[{"digest":"arm64-image"},{"digest":"${publishedAmd64}"}]}' ;;
  *) printf '%s' ${digestOf("c")} ;;
esac`,
          },
          temp,
        });

        return {
          ...run,
          create: readFileSync(path.join(temp, "create"), "utf-8"),
        };
      });

    const published = merge("amd64-image");

    expect(published.create).toEndWith(
      `ghcr.io/peal-social/peal@${digestOf("a")} ghcr.io/peal-social/peal@${digestOf("b")}`
    );
    expect(published.output).toContain(`digest=${digestOf("c")}`);

    const replaced = merge("other-image");

    expect(replaced.exitCode).toBe(1);
    expect(replaced.output).not.toContain("digest=");
  });

  it("deploys only an image that the release workflow built", () => {
    const image = `ghcr.io/peal-social/peal@sha256:${"a".repeat(64)}`;

    const resolve = (attested: boolean) =>
      withTempDir((temp) =>
        runStep({
          cwd: temp,
          env: {
            EVENT_NAME: "workflow_dispatch",
            GIT_REF: "refs/heads/main",
            GIT_SHA: "1111111111111111111111111111111111111111",
            INPUT_IMAGE_DIGEST: image,
            REPO: "peal-social/peal",
            STACK: "app",
          },
          script: scriptOf(
            "deploy.yml",
            "plan",
            "Resolve immutable GHCR @sha256: image digest"
          ),
          stubs: {
            docker: `echo sha256:${"a".repeat(64)}`,
            gh: `[ "$1 $2 $3" = "attestation verify oci://${image}" ] || exit 1
exit ${attested ? "0" : "1"}`,
            sleep: "exit 0",
          },
          temp,
        })
      );

    expect(resolve(true).output).toContain(`image_digest=${image}`);

    const refused = resolve(false);
    expect(refused.exitCode).toBe(1);
    expect(refused.output).not.toContain("image_digest=");
  });

  it("deploys an image named by a tag only when it was built from that commit", () => {
    const released = "1".repeat(40);
    const earlier = "2".repeat(40);

    const resolve = (input: {
      readonly builtFrom: string;
      readonly digest?: string;
      readonly ref: string;
    }) =>
      withTempDir((temp) =>
        runStep({
          cwd: temp,
          env: {
            BUILT_FROM: input.builtFrom,
            EVENT_NAME: input.ref.startsWith("refs/tags/")
              ? "push"
              : "workflow_dispatch",
            GIT_REF: input.ref,
            GIT_REF_NAME: input.ref.replace(/^refs\/(?:heads|tags)\//u, ""),
            GIT_SHA: released,
            INPUT_IMAGE_DIGEST: input.digest ?? "",
            REPO: "peal-social/peal",
            STACK: "app",
          },
          script: scriptOf(
            "deploy.yml",
            "plan",
            "Resolve immutable GHCR @sha256: image digest"
          ),
          stubs: {
            docker: `echo ${digestOf("a")}`,
            // Verifies like `gh` does: --source-digest has to be the commit that was built.
            gh: `if [ "$1" = "api" ]; then
  echo '[{"check_runs":[{"id":1,"name":"Container Vulnerability Scan (Trivy)","status":"completed","conclusion":"success"}]}]'
  exit 0
fi
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--source-digest" ] && [ "$2" != "$BUILT_FROM" ]; then exit 1; fi
  shift
done`,
            sleep: "exit 0",
          },
          temp,
        })
      );

    const image = `ghcr.io/peal-social/peal@${digestOf("a")}`;

    for (const ref of ["refs/tags/v1.3.0", "refs/heads/main"]) {
      expect(resolve({ builtFrom: released, ref }).output).toContain(
        `image_digest=${image}`
      );

      const moved = resolve({ builtFrom: earlier, ref });
      expect(moved.exitCode).toBe(1);
      expect(moved.log).toContain(released);
      expect(moved.output).not.toContain("image_digest=");
    }

    // A rollback names an image that an earlier commit built.
    expect(
      resolve({ builtFrom: earlier, digest: image, ref: "refs/heads/main" })
        .output
    ).toContain(`image_digest=${image}`);
  });
});

/** Runs git and returns its output. */
const git = (cwd: string, ...args: readonly string[]): string => {
  const result = Bun.spawnSync(
    [
      "git",
      "-c",
      "user.name=Peal",
      "-c",
      "user.email=peal@peal.example",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, stderr: "pipe", stdout: "pipe" }
  );

  if (result.exitCode !== 0) {
    throw new Error(result.stderr.toString());
  }

  return result.stdout.toString().trim();
};

/** Syncs one changed file and lets the push job decide whether it reaches the branch. */
const pushSynced = (changedFile: string) =>
  withTempDir((temp) => {
    const origin = path.join(temp, "origin.git");
    const synced = path.join(temp, "synced");
    const pushing = path.join(temp, "pushing");
    const branch = "dependabot/bun/alchemy-effect";

    git(temp, "init", "--quiet", "--bare", "--initial-branch=main", origin);
    git(temp, "clone", "--quiet", origin, synced);
    git(synced, "checkout", "--quiet", "-b", branch);
    writeFileSync(path.join(synced, "package.json"), "{}\n");
    git(synced, "add", ".");
    git(synced, "commit", "--quiet", "-m", "bump");
    git(synced, "push", "--quiet", "origin", branch);
    const pushed = git(synced, "rev-parse", "HEAD");
    git(temp, "clone", "--quiet", "--branch", branch, origin, pushing);

    const changed = path.join(synced, changedFile);
    mkdirSync(path.dirname(changed), { recursive: true });
    writeFileSync(changed, "synced\n");
    git(synced, "add", ".");
    git(synced, "commit", "--quiet", "-m", "sync");
    git(
      synced,
      "bundle",
      "create",
      "--quiet",
      path.join(temp, "subtrees.bundle"),
      `${pushed}..HEAD`
    );

    const { exitCode } = runStep({
      cwd: pushing,
      env: {
        GH_TOKEN: "synthetic-token",
        GITHUB_REF_NAME: branch,
        GITHUB_SHA: pushed,
      },
      script: scriptOf("subtrees.yml", "push", "Push the subtree commits"),
      stubs: { base64: "echo synthetic" },
      temp,
    });

    return {
      exitCode,
      moved: git(origin, "rev-parse", branch) !== pushed,
    };
  });

describe("subtree sync", () => {
  it("keeps credentials out of every job that runs the branch's packages", () => {
    const { jobs } = decodeWorkflow(
      Bun.YAML.parse(readRepoFile(".github/workflows/subtrees.yml"))
    );

    const jobsWithPackages = Object.values(jobs).filter(({ steps }) =>
      steps.some(({ run }) => run?.includes("bun ") === true)
    );

    expect(jobsWithPackages).toHaveLength(1);

    for (const job of jobsWithPackages) {
      expect(JSON.stringify(job.steps)).not.toMatch(/secrets\.|github\.token/u);
      expect(Object.values(job.permissions ?? {})).not.toContain("write");
    }
  });

  it("pushes subtree updates and refuses any other change", () => {
    expect(pushSynced(".repos/vendor/effect/README.md")).toStrictEqual({
      exitCode: 0,
      moved: true,
    });
    expect(pushSynced(".github/workflows/release.yml")).toStrictEqual({
      exitCode: 1,
      moved: false,
    });
    expect(pushSynced("package.json")).toStrictEqual({
      exitCode: 1,
      moved: false,
    });
  });
});

describe("container image", () => {
  const instructions = readRepoFile("Dockerfile")
    .replaceAll(/^#.*\n/gmu, "")
    .replaceAll("\\\n", " ")
    .split("\n");

  it("installs every dependency from the lockfile", () => {
    const installs = instructions.flatMap((line) =>
      line.split("&&").filter((command) => command.includes("bun install"))
    );

    expect(installs.length).toBeGreaterThan(1);

    for (const install of installs) {
      expect(install).toContain("--frozen-lockfile");
    }

    expect(
      instructions.filter((line) => /\brm\b[^&]*bun\.lock/u.test(line))
    ).toStrictEqual([]);
  });

  it("applies the release-age rule of bunfig.toml", () => {
    const copied = instructions.findIndex(
      (line) => line.startsWith("COPY ") && line.includes("bunfig.toml")
    );

    const installed = instructions.findIndex((line) =>
      line.includes("bun install")
    );

    expect(copied).toBeGreaterThan(-1);
    expect(copied).toBeLessThan(installed);
  });

  it("resolves the server's production dependencies to the locked versions", () => {
    const install = instructions
      .flatMap((line) => line.split("&&"))
      .find((command) => command.includes("--production"));

    withTempDir((temp) => {
      for (const file of [
        "package.json",
        "bun.lock",
        "bunfig.toml",
        ...new Glob("packages/*/package.json").scanSync({ cwd: REPO_ROOT }),
      ]) {
        cpSync(path.join(REPO_ROOT, file), path.join(temp, file));
      }

      const dryRun = Bun.spawnSync(
        ["bash", "-c", `${install ?? "exit 1"} --dry-run`],
        { cwd: temp, stderr: "pipe", stdout: "pipe" }
      );

      expect(dryRun.exitCode).toBe(0);
      expect(readFileSync(path.join(temp, "bun.lock"), "utf-8")).toBe(
        readRepoFile("bun.lock")
      );
      expect(existsSync(path.join(temp, "node_modules"))).toBe(false);
    });
  });
});
