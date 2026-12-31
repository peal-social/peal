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
  statSync,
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

const decodeEnvironments = Schema.decodeUnknownSync(
  Schema.Struct({
    jobs: Schema.Record(
      Schema.String,
      Schema.Struct({ environment: Schema.optional(Schema.Unknown) })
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

const environmentsOf = (file: string) =>
  Object.values(
    decodeEnvironments(
      Bun.YAML.parse(readRepoFile(`.github/workflows/${file}`))
    ).jobs
  ).map(({ environment }) => JSON.stringify(environment));

const digestOf = (character: string) => `sha256:${character.repeat(64)}`;

const imageOf = (character: string): string =>
  `ghcr.io/peal-social/peal@${digestOf(character)}`;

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

/** The summary of a deployment's plan job, which holds no production secret. */
const planSummaryOf = (stack: string, target = "production") =>
  withTempDir((temp) => {
    const { exitCode, summary } = runStep({
      cwd: REPO_ROOT,
      env: {
        CLOUDFLARE_ACCOUNT_ID: "synthetic-account",
        CLOUDFLARE_API_TOKEN: "synthetic-token",
        PLAN_STAGE: "prod",
        STACK: stack,
        TARGET: target,
      },
      script: scriptOf("deploy.yml", "plan", "Run Alchemy plan"),
      stubs: { bun: "exit 1" },
      temp,
    });

    expect(exitCode).toBe(0);

    return summary;
  });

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

  it("says what to read before approving when production can't be planned yet", () => {
    expect(planSummaryOf("app")).toContain("read the staging plan below");
    expect(planSummaryOf("global")).toContain("plan:global -- --stage prod");
    expect(planSummaryOf("global")).not.toContain("staging plan");
    expect(planSummaryOf("app", "staging")).not.toContain("approve production");
  });

  it("shows what staging replaced or deleted, without property values", () => {
    withTempDir((temp) => {
      const { exitCode, summary } = runStep({
        cwd: REPO_ROOT,
        env: { ...PLAN_ENV, STACK: "telemetry" },
        script: scriptOf(
          "deploy.yml",
          "deploy-staging",
          "Deploy staging stack"
        ),
        stubs: { bun: PLAN_STUB },
        temp,
      });

      expect(exitCode).toBe(0);
      expect(summary).toContain("Destructive");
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

    const buildArguments = (ref: string, arch: "amd64" | "arm64" = "arm64") =>
      withTempDir((temp) => {
        runStep({
          cwd: temp,
          env: {
            ARCH: arch,
            GITHUB_REF: ref,
            GIT_REF: ref,
            GIT_REF_NAME: path.basename(ref),
            GIT_SHA: "1111111111111111111111111111111111111111",
            PLATFORM: `linux/${arch}`,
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
      for (const arch of ["arm64", "amd64"] as const) {
        const args = buildArguments(ref, arch);
        expect(args).toContain("--no-cache");
        expect(args).not.toContain("--cache-from");
      }
    }

    expect(buildArguments("refs/heads/main", "arm64")).toContain(
      "type=registry,ref=ghcr.io/peal-social/peal:buildcache-arm64,mode=max,compression=zstd"
    );
    expect(buildArguments("refs/heads/main", "amd64")).not.toContain(
      "--cache-to"
    );
  });

  it("builds the backup image from the server image it just pushed", () => {
    const build = (serverDigest: string) =>
      withTempDir((temp) => {
        const run = runStep({
          cwd: REPO_ROOT,
          env: {
            ARCH: "arm64",
            GIT_SHA: "1".repeat(40),
            PLATFORM: "linux/arm64",
            SERVER_DIGEST: serverDigest,
          },
          script: scriptOf(
            "app-images.yml",
            "build",
            "Build and push backup image"
          ),
          stubs: {
            docker: `printf '%s' "$*" > "$RUNNER_TEMP/docker"
echo '{"containerimage.digest":"${digestOf("b")}"}' > "$RUNNER_TEMP/backup-image.json"`,
          },
          temp,
        });

        return {
          ...run,
          args: existsSync(path.join(temp, "docker"))
            ? readFileSync(path.join(temp, "docker"), "utf-8")
            : "",
        };
      });

    const built = build(digestOf("a"));

    // The stack builds the image itself when none was published, on the same PostgreSQL.
    const [postgresImage] =
      /postgres:18@sha256:[0-9a-f]{64}/u.exec(
        readRepoFile("packages/stacks/src/app.stack.ts")
      ) ?? [];

    expect(postgresImage).toBeDefined();
    expect(built.args).toContain(`POSTGRES_IMAGE=${String(postgresImage)} `);
    expect(built.args).toContain(
      `PEAL_SERVER_IMAGE=ghcr.io/peal-social/peal@${digestOf("a")} `
    );
    expect(built.args).toContain("--no-cache");
    expect(built.args).toContain(":backup-sha-111111111111-arm64 ");
    expect(built.output).toContain(`digest_arm64=${digestOf("b")}`);
    expect(build("").exitCode).toBe(1);
  });

  it("signs only the two images its own build jobs pushed", () => {
    const merge = (publishedAmd64: string) =>
      withTempDir((temp) => {
        const run = runStep({
          cwd: temp,
          env: {
            BACKUP_DIGEST_AMD64: digestOf("d"),
            BACKUP_DIGEST_ARM64: digestOf("e"),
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
  *"imagetools create"*) printf '%s\\n' "$*" >> "$RUNNER_TEMP/create" ;;
  *"--raw"*${digestOf("d")}) echo '{"manifests":[{"digest":"amd64-backup"}]}' ;;
  *"--raw"*${digestOf("e")}) echo '{"manifests":[{"digest":"arm64-backup"}]}' ;;
  *"--raw"*${digestOf("f")}) echo '{"manifests":[{"digest":"arm64-backup"},{"digest":"amd64-backup"}]}' ;;
  *":backup-sha-111111111111 "*) printf '%s' ${digestOf("f")} ;;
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
          create: readFileSync(path.join(temp, "create"), "utf-8")
            .trim()
            .split("\n"),
        };
      });

    const published = merge("amd64-image");

    // A deploy starts once it finds the server image, so the backup image has to be there first.
    expect(published.create).toHaveLength(2);
    expect(published.create[0]).toEndWith(
      `:backup-sha-111111111111 ${imageOf("d")} ${imageOf("e")}`
    );
    expect(published.create[1]).toEndWith(
      `:sha-111111111111 ${imageOf("a")} ${imageOf("b")}`
    );
    expect(published.output).toContain(`backup_digest=${digestOf("f")}\n`);
    expect(published.output).toContain(`\ndigest=${digestOf("c")}`);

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

  it("deploys the backup image only when it was built from the server image's commit", () => {
    const server = `ghcr.io/peal-social/peal@${digestOf("a")}`;
    const commit = "1".repeat(40);

    const resolve = (input: {
      readonly backupBuiltFrom?: string;
      readonly revision?: string;
    }) =>
      withTempDir((temp) =>
        runStep({
          cwd: temp,
          env: {
            BACKUP_BUILT_FROM: input.backupBuiltFrom ?? "",
            EVENT_NAME: "workflow_dispatch",
            GIT_REF: "refs/heads/main",
            GIT_SHA: "3".repeat(40),
            INPUT_IMAGE_DIGEST: server,
            REPO: "peal-social/peal",
            REVISION: input.revision ?? "",
            STACK: "app",
          },
          script: scriptOf(
            "deploy.yml",
            "plan",
            "Resolve immutable GHCR @sha256: image digest"
          ),
          stubs: {
            docker: `case "$*" in
  *"{{json .Image}}"*) echo '{"linux/amd64":{"config":{"Labels":{"org.opencontainers.image.revision":"'"$REVISION"'"}}}}' ;;
  *":backup-sha-111111111111") [ -n "$BACKUP_BUILT_FROM" ] && echo ${digestOf("b")} ;;
  *":backup-"*) exit 1 ;;
  *) echo ${digestOf("a")} ;;
esac`,
            gh: `case "$*" in
  *${digestOf("b")}*"--source-digest $BACKUP_BUILT_FROM") exit 0 ;;
  *${digestOf("b")}*) exit 1 ;;
esac`,
            sleep: "exit 0",
          },
          temp,
        })
      );

    const found = resolve({ backupBuiltFrom: commit, revision: commit });
    expect(found.output).toContain(
      `backup_image=ghcr.io/peal-social/peal@${digestOf("b")}\n`
    );

    // Someone moved the tag, no backup image was published, or the image has no commit.
    for (const input of [
      { backupBuiltFrom: "2".repeat(40), revision: commit },
      { revision: commit },
      {},
    ]) {
      const { exitCode, output } = resolve(input);
      expect(exitCode).toBe(0);
      expect(output).toContain(`image_digest=${server}\n`);
      expect(output).toContain("backup_image=\n");
    }
  });

  it("deploys the same two images to production as to staging", () => {
    const verify = (stagingBackup: string) =>
      withTempDir((temp) =>
        runStep({
          cwd: temp,
          env: {
            PLAN_BACKUP_IMAGE: imageOf("b"),
            PLAN_IMAGE_DIGEST: imageOf("a"),
            STACK: "app",
            STAGING_BACKUP_IMAGE: stagingBackup,
            STAGING_IMAGE_DIGEST: imageOf("a"),
          },
          script: scriptOf(
            "deploy.yml",
            "deploy-production",
            "Verify promoted"
          ),
          stubs: {},
          temp,
        })
      );

    expect(verify(imageOf("b")).output).toContain(
      `backup_image=${imageOf("b")}\n`
    );
    expect(verify(imageOf("c")).exitCode).toBe(1);
    expect(verify("").exitCode).toBe(1);
  });
});

const countCall = `printf 'x' >> "$RUNNER_TEMP/calls"`;

const callsIn = (temp: string): number =>
  readFileSync(path.join(temp, "calls"), "utf-8").length;

const installWorkspace = (temp: string, timeoutStub: string) => {
  const script = decodeAction(
    Bun.YAML.parse(readRepoFile(".github/actions/setup-peal/action.yml"))
  ).runs.steps.find(
    ({ name }) => name?.startsWith("Install workspace") === true
  )?.run;

  return runStep({
    cwd: temp,
    env: { INSTALL_ARGS: "--frozen-lockfile --filter 'a b'" },
    script: script ?? "exit 0",
    stubs: {
      bun: `printf '%s\\n' "$@"`,
      timeout: `${countCall}\n${timeoutStub}`,
    },
    temp,
  });
};

const destroyPreview = (temp: string, alchemy: string) => {
  const bin = path.join(temp, "packages/stacks/node_modules/.bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    path.join(bin, "alchemy"),
    `#!/bin/bash\n${countCall}\n${alchemy}\n`
  );
  chmodSync(path.join(bin, "alchemy"), 0o755);

  return runStep({
    cwd: temp,
    env: { PR_NUMBER: "7" },
    script: scriptOf("site-preview.yml", "cleanup", "Destroy ephemeral"),
    stubs: { sleep: "exit 0" },
    temp,
  });
};

describe("steps that depend on a service outside GitHub", () => {
  it("starts bun install once more when it hangs", () => {
    withTempDir((temp) => {
      const { exitCode, log } = installWorkspace(
        temp,
        `[ "$(cat "$RUNNER_TEMP/calls")" = x ] && exit 124\nshift 2\nexec "$@"`
      );

      expect(exitCode).toBe(0);
      expect(callsIn(temp)).toBe(2);
      expect(log).toContain("::warning title=bun install hung");
      expect(log).toContain("install\n--frozen-lockfile\n--filter\na b\n");
    });
  });

  it("never repeats a bun install that fails", () => {
    withTempDir((temp) => {
      expect(installWorkspace(temp, "exit 1").exitCode).toBe(1);
      expect(callsIn(temp)).toBe(1);
    });
  });

  it("destroys the preview of a closed pull request after an error of Cloudflare's API", () => {
    withTempDir((temp) => {
      const { exitCode } = destroyPreview(
        temp,
        `[ "$(cat "$RUNNER_TEMP/calls")" != x ]`
      );

      expect(exitCode).toBe(0);
      expect(callsIn(temp)).toBe(2);
    });
  });

  it("fails when a preview stays online", () => {
    withTempDir((temp) => {
      const { exitCode, log } = destroyPreview(temp, "exit 1");

      expect(exitCode).toBe(1);
      expect(log).toContain("Re-run this job to destroy pr-7");
    });
  });
});

describe("credentials", () => {
  const jobs = [
    ...new Glob(".github/workflows/*.yml").scanSync({
      cwd: REPO_ROOT,
      dot: true,
    }),
  ].flatMap((file) => {
    const workflow = Bun.YAML.parse(readRepoFile(file));
    const { jobs: environments } = decodeEnvironments(workflow);

    return Object.entries(decodeWorkflow(workflow).jobs).map(([id, job]) => ({
      environment: environments[id]?.environment,
      job,
      name: `${path.basename(file)} ${id}`,
    }));
  });

  // `deploy-plan` and `staging` skip the approval, so code from a pull request must not enter them.
  it("keeps the environments of a deployment out of pull request workflows", () => {
    const [plan, staging, production] = environmentsOf("deploy.yml");

    expect(plan).toBe('"deploy-plan"');
    expect(staging).toContain('"staging"');
    expect(production).toContain('"production"');

    for (const file of ["stacks-plan.yml", "site-preview.yml"]) {
      for (const environment of environmentsOf(file)) {
        expect(environment).toMatch(/"(?:stacks-plan|site-preview)"/u);
      }
    }
  });

  // A workflow on any branch can read a repository secret.
  it("reads secrets only in jobs that enter an environment", () => {
    const unguarded = jobs.filter(
      ({ environment, job }) =>
        environment === undefined &&
        /secrets\.(?!GITHUB_TOKEN\b)/u.test(JSON.stringify(job))
    );

    expect(jobs.length).toBeGreaterThan(0);
    expect(unguarded.map(({ name }) => name)).toStrictEqual([]);
  });

  // While the repository's own token can write the package, so can any branch.
  it("publishes the container image with the token of the publish environment", () => {
    const publishers = jobs.filter(
      ({ job }) => job.permissions?.["packages"] === "write"
    );

    expect(publishers.map(({ name }) => name)).toStrictEqual([
      "app-images.yml build",
      "app-images.yml merge",
    ]);

    for (const { environment, job } of publishers) {
      expect(environment).toBe("publish");
      expect(
        job.steps.find(
          ({ uses }) => uses?.startsWith("docker/login-action@") === true
        )?.with?.["password"]
      ).toMatch(/secrets\.GHCR_TOKEN\b/u);
    }
  });
});

describe("self-hosted updates", () => {
  const settings = `BETTER_AUTH_SECRET=synthetic
PEAL_IMAGE=ghcr.io/peal-social/peal@${digestOf("0")}
PEAL_ENCRYPTION_KEY=synthetic`;

  const update = (input: {
    readonly mode?: number;
    readonly signedBy: string;
    readonly stubs?: Record<string, string>;
    readonly version?: string;
  }) =>
    withTempDir((temp) => {
      const server = path.join(temp, "server");
      mkdirSync(server);
      writeFileSync(path.join(server, ".env"), settings);
      chmodSync(path.join(server, ".env"), input.mode ?? 0o600);
      cpSync(path.join(REPO_ROOT, "update.sh"), path.join(server, "update.sh"));

      const { exitCode } = runStep({
        cwd: temp,
        env: { SIGNED_BY: input.signedBy },
        script: `./server/update.sh ${input.version ?? ""}`,
        stubs: {
          // Verifies like cosign does: the signer has to match the expression.
          docker: `printf '%s\\n' "$*" >> "$RUNNER_TEMP/docker"
case "$1 $2" in
  "buildx imagetools") echo ${digestOf("a")} ;;
  "run --rm")
    while [ "$1" != "--certificate-identity-regexp" ]; do shift; done
    printf '%s' "$SIGNED_BY" | grep -Eq "$2" ;;
esac`,
          ...input.stubs,
        },
        temp,
      });

      const { mode } = statSync(path.join(server, ".env"));
      chmodSync(path.join(server, ".env"), 0o600);

      return {
        commands: existsSync(path.join(temp, "docker"))
          ? readFileSync(path.join(temp, "docker"), "utf-8")
          : "",
        exitCode,
        files: [
          ...new Glob("*").scanSync({ cwd: server, dot: true }),
        ].toSorted(),
        mode: mode % 0o1000,
        settings: readFileSync(path.join(server, ".env"), "utf-8"),
      };
    });

  const workflow =
    "https://github.com/peal-social/peal/.github/workflows/app-images.yml";

  it("starts the exact image that the release workflow built", () => {
    for (const ref of ["refs/heads/main", "refs/tags/v1.2.3"]) {
      const updated = update({ signedBy: `${workflow}@${ref}` });

      expect(updated.exitCode).toBe(0);
      expect(updated.settings).toBe(`BETTER_AUTH_SECRET=synthetic
PEAL_ENCRYPTION_KEY=synthetic
PEAL_IMAGE=ghcr.io/peal-social/peal@${digestOf("a")}
`);
      expect(updated.files).toStrictEqual([".env", "update.sh"]);
      expect(updated.commands).toContain("peal-social/peal:latest");
      expect(updated.commands).toContain("compose up -d");
    }

    expect(
      update({ signedBy: `${workflow}@refs/tags/v1.2.3`, version: "1.2.3" })
        .commands
    ).toContain("ghcr.io/peal-social/peal:1.2.3 ");
  });

  it("changes nothing when another workflow pushed the image", () => {
    for (const signedBy of [
      "",
      `${workflow}@refs/heads/other`,
      "https://github.com/peal-social/peal/.github/workflows/other.yml@refs/heads/main",
    ]) {
      const refused = update({ signedBy });

      expect(refused.exitCode).not.toBe(0);
      expect(refused.settings).toBe(settings);
      expect(refused.commands).not.toContain("compose");
    }
  });

  // Root can read every file.
  it.skipIf(process.getuid?.() === 0)(
    "keeps the secrets when it can't read them",
    () => {
      const refused = update({
        mode: 0o000,
        signedBy: `${workflow}@refs/heads/main`,
      });

      expect(refused.exitCode).not.toBe(0);
      expect(refused.settings).toBe(settings);
      expect(refused.commands).not.toContain("compose");
    }
  );

  it.skipIf(process.getuid?.() === 0)(
    "updates a server whose .env is read-only, and keeps it that way",
    () => {
      for (const mode of [0o400, 0o440]) {
        const updated = update({
          mode,
          signedBy: `${workflow}@refs/heads/main`,
        });

        expect(updated.exitCode).toBe(0);
        expect(updated.mode).toBe(mode);
        expect(updated.files).toStrictEqual([".env", "update.sh"]);
        expect(updated.settings).toBe(`BETTER_AUTH_SECRET=synthetic
PEAL_ENCRYPTION_KEY=synthetic
PEAL_IMAGE=ghcr.io/peal-social/peal@${digestOf("a")}
`);
        expect(updated.commands).toContain("compose up -d");
      }
    }
  );

  it("keeps the secrets when reading them fails half-way", () => {
    const refused = update({
      signedBy: `${workflow}@refs/heads/main`,
      stubs: {
        grep: `case "$1" in
  -v) echo BETTER_AUTH_SECRET=synthetic; exit 2 ;;
  *) exec /usr/bin/grep "$@" ;;
esac`,
      },
    });

    expect(refused.exitCode).not.toBe(0);
    expect(refused.settings).toBe(settings);
    expect(refused.commands).not.toContain("compose");
  });

  it("leaves the settings to whoever could read them", () => {
    const updated = update({
      mode: 0o640,
      signedBy: `${workflow}@refs/heads/main`,
    });

    expect(updated.exitCode).toBe(0);
    expect(updated.mode).toBe(0o640);
  });

  it("is how every guide updates a server", () => {
    const unchecked = [
      "SELF_HOST.md",
      ...new Glob("packages/site/src/content/{blog,docs}/**/*.mdx").scanSync({
        cwd: REPO_ROOT,
      }),
    ].filter((file) => readRepoFile(file).includes("docker compose pull"));

    expect(unchecked).toStrictEqual([]);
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
      .find((command) => command.includes("--production"))
      ?.replace(/^RUN\s+/u, "");

    withTempDir((temp) => {
      for (const file of [
        "package.json",
        "bun.lock",
        "bunfig.toml",
        ...new Glob("packages/*/package.json").scanSync({ cwd: REPO_ROOT }),
        ...new Glob("packages/*/patches/*.patch").scanSync({ cwd: REPO_ROOT }),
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
