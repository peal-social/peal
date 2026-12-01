# peal-cli

What changed in each release of `peal`, the command line, published as
executables on Peal's GitHub releases (`peal-cli-v<version>`). The newest is
first. `bun scripts/release.ts version peal-cli <patch|minor|major>` starts
an entry; the package's guide says how a release goes.

## 0.1.1

- feat(stacks): serve the command line's install scripts at cli.peal.social
- feat(release): ship the command line to every channel from its GitHub release
- feat(release): build the command line's image with Alchemy and its npm launcher in TypeScript on Effect
- feat(cli): publish the npm package as @peal-social/cli, which npm accepts
- feat(cli): one npm package, the command line on Node.js, without platform packages
- docs(cli): install the command line with the script, Homebrew, PowerShell, npm, Scoop or Docker

## 0.1.0

- The first release of `peal` as one executable for macOS (arm64, x64),
  Linux (x64, arm64) and Windows (x64), each with its SHA-256 checksum in
  `SHA256SUMS` and a provenance attestation.
- One subcommand per domain model, signed in with `peal login` or a
  workspace's API key in `PEAL_API_KEY`, answering in JSON.
