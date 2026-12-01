# peal-cli

The `peal` command over the domain models' Apis, with its own lists of what a person gets, and its help pages in `out/help.txt`.

Each release is a set of executables for macOS, Linux and Windows on [Peal's GitHub releases](https://github.com/peal-social/peal/releases/latest), with their checksums and provenance attestations, and every other way to install it reads from there:

| Channel        | Command                                              | Made by                                                                                     |
| -------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Install script | `curl -fsSL https://cli.peal.social/install.sh \| sh` | [`install/`](install), carried by each release; cli.peal.social redirects to the latest's |
| PowerShell     | `irm https://cli.peal.social/install.ps1 \| iex`      | the same                                                                                    |
| Homebrew       | `brew install peal-social/tap/peal`                  | [peal-social/homebrew-tap](https://github.com/peal-social/homebrew-tap), from `SHA256SUMS` |
| Scoop          | `scoop install peal/peal`, after adding that bucket  | the same repository's `bucket/`                                                             |
| npm            | `npm install --global @peal-social/cli`, `npx @peal-social/cli` | [`scripts/npm.ts`](scripts/npm.ts): `@peal-social/cli` and `@peal-social/peal-<os>-<arch>` |
| Container      | `docker run ghcr.io/peal-social/peal-cli`            | the [CLI image stack](../peal-stacks/cli-image), from the release's Linux executables       |

How to install it is in the [docs](https://docs.peal.social/developers/cli#install), and what changed in each release in [`CHANGELOG.md`](CHANGELOG.md).

The layout, the dependency rule and how to run it are in [`packages/peal-domain/README.md`](../peal-domain/README.md).
