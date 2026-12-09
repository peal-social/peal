// The package.json npm gets, in dist/ beside the compiled SDK: the
// workspace's own (package.json) runs src/ against types/, which Node.js
// cannot do inside node_modules, so the published one points at the
// JavaScript and the declarations `scripts/build.ts` compiles, and carries
// nothing the workspace needs to build it.
import { Schema } from "effect";

const SourceManifest = Schema.Struct({
  bugs: Schema.String,
  description: Schema.String,
  homepage: Schema.String,
  license: Schema.String,
  name: Schema.String,
  repository: Schema.Struct({
    directory: Schema.String,
    type: Schema.String,
    url: Schema.String,
  }),
  version: Schema.String,
});

const decodeSource = Schema.decodeUnknownSync(
  Schema.fromJsonString(SourceManifest)
);

/** The published package.json, from the text of the workspace's. */
export const publishedManifest = (source: string) => {
  const manifest = decodeSource(source);

  return {
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    keywords: ["peal", "social media", "scheduling", "api", "sdk", "openapi"],
    homepage: manifest.homepage,
    bugs: manifest.bugs,
    license: manifest.license,
    repository: manifest.repository,
    type: "module",
    sideEffects: false,
    // Each call's time limit needs `AbortSignal.any`, which Node.js has
    // from 20.3.
    engines: { node: ">=20.3.0" },
    main: "./index.js",
    types: "./index.d.ts",
    exports: {
      ".": { types: "./index.d.ts", default: "./index.js" },
    },
    publishConfig: { access: "public", provenance: true },
  } as const;
};
