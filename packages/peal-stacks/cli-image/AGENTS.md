# The CLI image stack

`ghcr.io/peal-social/peal-cli`: the `peal` command line in a container,
for CI pipelines and systems its executables do not run on (Linux with
musl), as an Alchemy stack on `@alchemy.run/docker`. It replaces a
Dockerfile and a workflow step building it.

- `alchemy.run.ts` is the stack; `src/CliImage.ts` its program: two
  `Docker.Image`s of one build, tagged with the release's version and
  `latest`, for `linux/amd64` and `linux/arm64`, pushed to GHCR.
- `src/BuildContext.ts` writes the build context before anything is built:
  the release's two Linux executables, each checked against the release's
  `SHA256SUMS` and named by Docker's architecture, and the Dockerfile,
  which is TypeScript here (`dockerfile`): the pinned distroless base
  (`src/Settings.ts`, by digest), the executable, the OCI labels, no
  `RUN`, so neither architecture needs emulation. The image runs the bytes
  the release attested.
- The release workflow deploys it (`cli-image` in
  `.github/workflows/release.yml`) after the release is published, then
  attests the pushed digest. Its state is local to the run (`localState()`):
  one deploy per release, nothing to destroy, no credential beyond the
  run's own `GITHUB_TOKEN`.
- Settings, all from the environment (`src/Settings.ts`):
  `PEAL_CLI_VERSION`, `PEAL_CLI_REVISION`, `PEAL_CLI_RELEASE` (the folder
  of the release's files), `PEAL_CLI_CONTEXT` (where the build context is
  written), and `GITHUB_ACTOR` with `GITHUB_TOKEN` to push. Without the
  last two it builds and pushes nothing: a check on a developer's machine.
- Building both architectures in one image needs Docker's containerd image
  store (Docker Desktop's default; the workflow turns it on on its runner).
- GHCR's package settings (its visibility, public, and its link to the
  repository) are not in any provider: GitHub's API cannot change a
  package's visibility. They were set once by hand after the first push.

## Running it by hand

From this folder, with a release's files in a folder:

```sh
PEAL_CLI_VERSION=0.1.1 PEAL_CLI_REVISION=$(git rev-parse HEAD) \
PEAL_CLI_RELEASE=/path/to/release PEAL_CLI_CONTEXT=/path/to/context \
  bunx alchemy deploy --stage release
```
