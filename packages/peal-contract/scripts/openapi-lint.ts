// Lints openapi.json, the document the contract writes, with vacuum, by
// the rules of openapi-lint.yaml and the findings openapi-lint-ignore.yaml
// accepts. An error fails the run; warnings are counted in the summary.
//
// vacuum is a Go binary: its npm package downloads it from GitHub when it
// installs, without checking what it got. This script downloads the
// release itself, checks it against the checksum pinned below (from the
// release's checksums.txt), and keeps it in .local/tools. Dependabot does
// not see it: upgrade by hand, with the new release's checksums.
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import path from "node:path";

import { $ } from "bun";

const version = "0.43.0";

/** Each release archive's SHA-256, by `process.platform`-`process.arch`. */
const archives = {
  "darwin-arm64": {
    name: "darwin_arm64",
    sha256: "f98de69865bcf87fa0f04635ed1e086e0a7f15e81a3d5117a2343a3cb592c262",
  },
  "darwin-x64": {
    name: "darwin_x86_64",
    sha256: "0bba67c8d4a213dbfd57c0355c3fe79eb0bf5eee059b781e9e515adc0c375851",
  },
  "linux-arm64": {
    name: "linux_arm64",
    sha256: "28994fff7f72ddb9bc3db693ac02bd02bd10673d2d4bb5a1e11bf1a0a3c62feb",
  },
  "linux-x64": {
    name: "linux_x86_64",
    sha256: "dda7f381ad4429b0a788b888e646989554246c0116e93b7cf577b1ed1e8864c5",
  },
} as const;

const contract = path.join(import.meta.dirname, "..");
const tools = path.join(contract, "..", "..", ".local", "tools", "vacuum");
const binary = path.join(tools, version, "vacuum");

const platform = `${process.platform}-${process.arch}`;
const archive = Object.entries(archives).find(([key]) => key === platform)?.[1];

if (archive === undefined) {
  throw new Error(
    `vacuum ${version} has no archive pinned for ${platform}: add its checksum to scripts/openapi-lint.ts.`
  );
}

const install = async ({
  name,
  sha256,
}: {
  readonly name: string;
  readonly sha256: string;
}): Promise<void> => {
  const file = `vacuum_${version}_${name}.tar.gz`;

  const response = await fetch(
    `https://github.com/daveshanley/vacuum/releases/download/v${version}/${file}`
  );

  if (!response.ok) {
    throw new Error(`Downloading ${file} failed: ${String(response.status)}`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const received = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

  if (received !== sha256) {
    throw new Error(
      `${file} does not have the pinned checksum (${sha256}): it has ${received}.`
    );
  }

  // Unpacked beside, on the same disk, then moved in whole, so an
  // interrupted run leaves no half-written binary behind.
  await mkdir(path.join(tools, version), { recursive: true });
  const unpacked = await mkdtemp(path.join(tools, "download-"));

  try {
    await Bun.write(path.join(unpacked, file), bytes);
    await $`tar -xzf ${file} vacuum`.cwd(unpacked).quiet();
    await rename(path.join(unpacked, "vacuum"), binary);
  } finally {
    await rm(unpacked, { force: true, recursive: true });
  }
};

if (!(await Bun.file(binary).exists())) {
  await install(archive);
}

const lint = async (...flags: readonly string[]) =>
  await $`${binary} lint openapi.json --ruleset openapi-lint.yaml --ignore-file openapi-lint-ignore.yaml --no-update-check --no-banner ${flags}`
    .cwd(contract)
    .nothrow();

const { exitCode } = await lint();

// The summary names each failing rule; its findings follow, where they are.
// vacuum renders the first thousand findings before it keeps the errors, so
// without --all-results the warnings would leave none of them shown.
if (exitCode !== 0) {
  await lint("--details", "--errors", "--all-results", "--no-clip");
}

process.exitCode = exitCode;
