// Installs a packed node (`npm pack` of this package, built) in a folder of
// its own, with the n8n-workflow this package is built against and nothing
// else, and loads each node and credential its `n8n` field lists with
// require(), as n8n does: the release workflow runs it on the tarball it
// publishes. `node scripts/smoke.mts <tarball>`.
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

import { Schema } from "effect";

const Manifest = Schema.Struct({
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  n8n: Schema.Struct({
    credentials: Schema.Array(Schema.String),
    nodes: Schema.Array(Schema.String),
  }),
  name: Schema.String,
  version: Schema.String,
});

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(Manifest)
);

// What a loaded node or credential is: a class whose instance describes it.
const Loaded = Schema.Record(
  Schema.String,
  Schema.declare(
    (value): value is new () => object => typeof value === "function"
  )
);

const decodeLoaded = Schema.decodeUnknownSync(Loaded);

const [tarballArgument] = process.argv.slice(2);

if (tarballArgument === undefined) {
  throw new Error("Usage: node scripts/smoke.mts <tarball>");
}

const tarball = path.resolve(tarballArgument);

const source = decodeManifest(
  readFileSync(path.join(import.meta.dirname, "../package.json"), "utf-8")
);

const n8nWorkflow = source.devDependencies?.["n8n-workflow"] ?? "latest";
const folder = mkdtempSync(path.join(tmpdir(), "peal-n8n-smoke-"));

try {
  writeFileSync(
    path.join(folder, "package.json"),
    JSON.stringify({ name: "smoke", private: true })
  );

  execFileSync(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      tarball,
      `n8n-workflow@${n8nWorkflow}`,
    ],
    { cwd: folder, stdio: "inherit" }
  );

  const installed = path.join(folder, "node_modules", source.name);

  const manifest = decodeManifest(
    readFileSync(path.join(installed, "package.json"), "utf-8")
  );

  if (Object.keys(manifest.dependencies ?? {}).length > 0) {
    throw new Error(`${manifest.name} has runtime dependencies`);
  }

  // Every devDependency is a version from npm: a workspace link or an
  // address would name what npm users cannot install.
  const unpublished = Object.entries(manifest.devDependencies ?? {}).filter(
    ([, version]) => !/^\d+\.\d+\.\d+/u.test(version)
  );

  if (unpublished.length > 0) {
    throw new Error(
      `${manifest.name} names devDependencies npm does not serve: ${unpublished.map(([name]) => name).join(", ")}`
    );
  }

  // The build's own files stay out of the package.
  const leftovers = readdirSync(installed, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith(".tsbuildinfo") || file.endsWith(".map"));

  if (leftovers.length > 0) {
    throw new Error(`${manifest.name} ships ${leftovers.join(", ")}`);
  }

  const load = createRequire(path.join(folder, "index.js"));

  for (const file of [...manifest.n8n.nodes, ...manifest.n8n.credentials]) {
    // `dist/nodes/Peal/Peal.node.js` exports the class `Peal`.
    const className = path.basename(file).split(".")[0] ?? "";
    const exported = decodeLoaded(load(path.join(installed, file)))[className];

    if (exported === undefined) {
      throw new Error(`${file} exports no class ${className}`);
    }

    process.stdout.write(`${file}: ${new exported().constructor.name}\n`);
  }

  process.stdout.write(
    `${manifest.name} ${manifest.version} installs and loads.\n`
  );
} finally {
  rmSync(folder, { force: true, recursive: true });
}
