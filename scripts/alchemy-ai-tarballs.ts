// Builds `@alchemy.run/ai` and `@alchemy.run/pi` from Alchemy's sources into
// vendor/alchemy-ai, because Alchemy's preview registry does not serve them
// yet. They are built and packed the way Alchemy's own CI publishes a build
// (its `pkg.yml`): a checkout of the commit with its distilled submodule,
// `pnpm install --frozen-lockfile`, each package's `build:package`, then its
// `pkg pack` code (`packPackage`), which repacks reproducibly and rewrites
// each dependency on another Alchemy package to that package's tarball on
// the registry. Here those tarballs are the ones pkg.alchemy.run serves for
// the same commit, which the workspace installs, so the AI packages share
// them as a registry build would. One difference: `@alchemy.run/pi` names
// `@alchemy.run/ai` by its version, not by a registry address that does not
// answer yet, so that an `overrides` entry can point it to the tarball here
// (Bun applies an override to a version, not to an address).
//
//   bun scripts/alchemy-ai-tarballs.ts [--commit <sha>] [--source <repository>] [--keep]
//
// --commit defaults to the Alchemy commit the workspace pins, --source to
// Alchemy's GitHub repository (a local clone, such as .local/alchemy, is
// faster). The checkout goes to a temporary folder, removed at the end
// unless --keep. Needs git, Node and the network; pnpm runs through npx at
// the version Alchemy's package.json names.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { $ } from "bun";
import { Schema } from "effect";

import {
  dependencySections,
  group,
  pinnedCommits,
  shortCommit,
  sources,
  tarballsFolder,
  workspacePins,
} from "./upstream-builds.ts";

/** The packages built, in dependency order, with their file in the folder. */
export const packages = [
  {
    directory: "packages/ai",
    file: "alchemy.run-ai.tgz",
    name: "@alchemy.run/ai",
  },
  {
    directory: "packages/pi",
    file: "alchemy.run-pi.tgz",
    name: "@alchemy.run/pi",
  },
] as const;

const root = path.resolve(import.meta.dirname, "..");
const output = path.join(root, tarballsFolder);

const Dependencies = Schema.optional(
  Schema.Record(Schema.String, Schema.String)
);

const SourceManifestSchema = Schema.Struct({
  dependencies: Dependencies,
  devDependencies: Dependencies,
  optionalDependencies: Dependencies,
  packageManager: Schema.optional(Schema.String),
  peerDependencies: Dependencies,
});

type SourceManifest = typeof SourceManifestSchema.Type;

const decodeSourceManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(SourceManifestSchema)
);

/** The workspace packages a package names (`workspace:`), in every section. */
export const workspaceDependencies = (
  manifest: SourceManifest
): readonly string[] => {
  const names = dependencySections.flatMap((section) =>
    Object.entries(manifest[section] ?? {})
      .filter(([, specifier]) => specifier.startsWith("workspace:"))
      .map(([name]) => name)
  );

  return [...new Set(names)].toSorted();
};

/** The `pnpm@<version>` Alchemy's package.json names. */
export const pnpmOf = (manifest: SourceManifest): string => {
  const version = group(
    /^pnpm@(?<version>\d+\.\d+\.\d+)/u.exec(manifest.packageManager ?? ""),
    "version"
  );

  if (version === undefined) {
    throw new Error("Alchemy's package.json names no pnpm version");
  }

  return `pnpm@${version}`;
};

/**
 * The driver that packs with Alchemy's own `packPackage`, written into the
 * checkout's `packages/pkg` so its imports resolve there, and run by Node.
 */
const driver = `import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as Effect from "effect/Effect";
import { packPackage } from "./src/cli/pack.ts";

const input = JSON.parse(process.argv[2]);
const program = Effect.gen(function* () {
  const links = new Map(Object.entries(input.links));
  const packed = [];
  for (const entry of input.packages) {
    const result = yield* packPackage({
      absDir: entry.dir,
      links,
      outDir: input.out,
      file: entry.file,
    }).pipe(Effect.scoped);
    packed.push({ name: entry.name, file: result.file, sha256: result.sha256, size: result.size, rewrites: result.rewrites });
  }
  return packed;
});
const packed = await Effect.runPromise(program.pipe(Effect.provide(PlatformServices)));
process.stdout.write(JSON.stringify(packed));
`;

const PackedSchema = Schema.Array(
  Schema.Struct({
    file: Schema.String,
    name: Schema.String,
    rewrites: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        section: Schema.String,
        url: Schema.String,
      })
    ),
    sha256: Schema.String,
    size: Schema.Number,
  })
);

type Packed = typeof PackedSchema.Type;

const decodePacked = Schema.decodeUnknownSync(
  Schema.fromJsonString(PackedSchema)
);

/** Where pkg.alchemy.run's tag for `name` at `commit` points, if it serves one. */
const servedTarball = async (
  name: string,
  commit: string
): Promise<string | undefined> => {
  const response = await fetch(
    `${sources.alchemy.registry}/${name}/${shortCommit(commit)}`,
    { method: "HEAD", redirect: "manual" }
  );

  const location = response.headers.get("location");

  return response.status === 302 && location !== null
    ? new URL(location, sources.alchemy.registry).toString()
    : undefined;
};

const pinnedAlchemy = async (): Promise<string> => {
  const pins = await workspacePins(root);
  const { alchemy } = pinnedCommits(pins);

  if (alchemy === undefined) {
    throw new Error("The workspace pins no Alchemy package: pass --commit");
  }

  return alchemy;
};

const option = (argv: readonly string[], name: string): string | undefined => {
  const index = argv.indexOf(name);

  return index === -1 ? undefined : argv[index + 1];
};

/** The checkout at `commit`, with the distilled submodule it builds against. */
const checkout = async (
  source: string,
  commit: string,
  work: string
): Promise<string> => {
  await $`git clone --quiet --no-checkout ${source} ${work}`;
  await $`git -C ${work} checkout --quiet --detach ${commit}`;
  await $`git -C ${work} submodule update --init --depth=1 -- submodules/distilled`;

  const head = await $`git -C ${work} rev-parse HEAD`.text();

  return head.trim();
};

/** Alchemy's install, then each package's own build. */
const build = async (work: string): Promise<void> => {
  const text = await readFile(path.join(work, "package.json"), "utf-8");
  const pnpm = pnpmOf(decodeSourceManifest(text));
  const filters = packages.flatMap((entry) => ["--filter", entry.name]);

  await $`npx --yes ${pnpm} install --frozen-lockfile`.cwd(work);
  await $`npx --yes ${pnpm} ${filters} run build:package`.cwd(work);
};

/**
 * Each dependency on another Alchemy package, linked to the tarball the
 * registry serves for this commit, as `pkg pack` links a build's own.
 */
const registryLinks = async (
  work: string,
  commit: string
): Promise<Readonly<Record<string, string>>> => {
  const built = new Set<string>(packages.map((entry) => entry.name));

  const manifests = await Promise.all(
    packages.map(
      async (entry) =>
        await readFile(
          path.join(work, entry.directory, "package.json"),
          "utf-8"
        )
    )
  );

  const names = [
    ...new Set(
      manifests.flatMap((text) =>
        workspaceDependencies(decodeSourceManifest(text))
      )
    ),
  ].filter((name) => !built.has(name));

  const served = await Promise.all(
    names.map(async (name) => ({
      name,
      url: await servedTarball(name, commit),
    }))
  );

  for (const { name, url } of served) {
    if (url === undefined) {
      process.stderr.write(
        `${name} is not served at ${shortCommit(commit)}: left at its version\n`
      );
    }
  }

  return Object.fromEntries(
    served.flatMap(({ name, url }) => (url === undefined ? [] : [[name, url]]))
  );
};

const pack = async (
  work: string,
  links: Readonly<Record<string, string>>
): Promise<{ readonly folder: string; readonly packed: Packed }> => {
  const folder = path.join(work, ".peal-pack");

  const input = JSON.stringify({
    links,
    out: folder,
    packages: packages.map((entry) => ({
      dir: path.join(work, entry.directory),
      file: entry.file,
      name: entry.name,
    })),
  });

  await mkdir(folder, { recursive: true });
  await writeFile(path.join(work, "packages/pkg/peal-pack.ts"), driver);

  const printed = await $`node peal-pack.ts ${input}`
    .cwd(path.join(work, "packages/pkg"))
    .text();

  return { folder, packed: decodePacked(printed) };
};

/** The tarballs, the licence and notices, the manifest and the README's commit. */
const publish = async (
  work: string,
  commit: string,
  folder: string,
  packed: Packed
): Promise<void> => {
  await mkdir(output, { recursive: true });

  // Apache-2.0 asks for the licence and the NOTICE, which names the
  // third-party notices.
  const copies = [
    ...packed.map((entry) => ({
      from: path.join(folder, entry.file),
      to: path.join(output, entry.file),
    })),
    ...["LICENSE", "NOTICE", "THIRD_PARTY_LICENSES.md"].map((file) => ({
      from: path.join(work, file),
      to: path.join(output, file),
    })),
  ];

  await Promise.all(
    copies.map(async (copy) => {
      await cp(copy.from, copy.to);
    })
  );

  for (const entry of packed) {
    process.stderr.write(
      `${entry.name}: ${entry.sha256} (${entry.size} bytes)\n`
    );

    for (const rewrite of entry.rewrites) {
      process.stderr.write(
        `  ${rewrite.section}.${rewrite.name} -> ${rewrite.url}\n`
      );
    }
  }

  const manifest = {
    commit,
    packages: packed.map((entry) => ({
      file: entry.file,
      name: entry.name,
      sha256: entry.sha256,
      size: entry.size,
    })),
  };

  await writeFile(
    path.join(output, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`
  );

  const readme = path.join(output, "README.md");
  const text = await readFile(readme, "utf-8").catch(() => "");

  if (text !== "") {
    await writeFile(
      readme,
      text.replace(
        /Built from commit `[0-9a-f]+`/u,
        `Built from commit \`${commit}\``
      )
    );
  }
};

const main = async (): Promise<void> => {
  const argv = process.argv.slice(2);
  const commit = option(argv, "--commit") ?? (await pinnedAlchemy());

  const source =
    option(argv, "--source") ??
    `https://github.com/${sources.alchemy.repository}.git`;

  const work = await mkdtemp(path.join(tmpdir(), "alchemy-ai-"));

  process.stderr.write(
    `Building Alchemy's AI packages at ${commit} in ${work}\n`
  );

  try {
    const full = await checkout(source, commit, work);

    await build(work);

    const links = await registryLinks(work, full);
    const { folder, packed } = await pack(work, links);

    await publish(work, full, folder, packed);
  } finally {
    if (!argv.includes("--keep")) {
      await rm(work, { force: true, recursive: true });
    }
  }
};

if (import.meta.main) {
  await main();
}
