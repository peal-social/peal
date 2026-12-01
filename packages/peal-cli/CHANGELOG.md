# peal-cli

What changed in each release of `peal`, the command line, published as
executables on Peal's GitHub releases (`peal-cli-v<version>`). The newest is
first. `bun scripts/release.ts version peal-cli <patch|minor|major>` starts
an entry; the package's guide says how a release goes.

## 0.1.0

- The first release of `peal` as one executable for macOS (arm64, x64),
  Linux (x64, arm64) and Windows (x64), each with its SHA-256 checksum in
  `SHA256SUMS` and a provenance attestation.
- One subcommand per domain model, signed in with `peal login` or a
  workspace's API key in `PEAL_API_KEY`, answering in JSON.
