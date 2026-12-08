# peal-cli

The `peal` command over the domain models' Apis, with its own lists of what a person gets, and its help pages in `out/help.txt`.

Each release is a set of executables for macOS, Linux and Windows on [Peal's GitHub releases](https://github.com/peal-social/peal/releases/latest), with their checksums and provenance attestations, and every other way to install it reads from there:

| Channel        | Command                                              | Made by                                                                                     |
| -------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Install script | `curl -fsSL https://cli.peal.social/install.sh \| sh` | [`install/`](install), carried by each release; cli.peal.social redirects to the latest's |
| PowerShell     | `irm https://cli.peal.social/install.ps1 \| iex`      | the same                                                                                    |
| Homebrew       | `brew install peal-social/tap/peal`                  | [peal-social/homebrew-tap](https://github.com/peal-social/homebrew-tap), from `SHA256SUMS` |
| Scoop          | `scoop install peal/peal`, after adding that bucket  | the same repository's `bucket/`                                                             |
| npm            | `npm install --global @peal-social/cli`, `npx @peal-social/cli` | [`scripts/npm.ts`](scripts/npm.ts): the command on Node.js 22.19+, one bundled file |
| Container      | `docker run ghcr.io/peal-social/peal-cli`            | the [CLI image stack](../peal-stacks/tooling/cli-image), from the release's Linux executables       |

## Resources

- [Peal CLI overview](https://peal.social/cli/) · [CLI documentation & install guide](https://docs.peal.social/peal-api/cli#install)
- [AI Agents & MCP](https://peal.social/agents/) · [2026 Platform Specs & Limits](https://peal.social/platform-specs/)
- [Pricing](https://peal.social/pricing/) · [`CHANGELOG.md`](CHANGELOG.md)
