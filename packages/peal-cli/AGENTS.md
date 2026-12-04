# peal-cli

`peal` CLI (`@peal-social/cli` on npm + native Bun binaries). Help snapshot (`test/HelpPages.test.ts`), npm bundle smoke (`test/npm.test.ts`), `shellcheck`, and the `Bun` global ban outside `src/bin.ts` (`oxlint.effect.config.ts`) are enforced automatically.

## Judgment

- Never expose staff, internal, `agent`, `legal`, secret-drawing/sealing, or browser-OAuth actions in the CLI; `notifications` acts as the signed-in person. Never print tokens or keys in output or errors.
- Installers must never use `sudo` or edit shell profiles (`~/.bashrc`, `~/.zshrc`, `~/.profile`), and must verify `SHA256SUMS` (+ attestation when `gh` is signed in).
- All distribution channels (installers, container, Homebrew, Scoop) consume GitHub releases, never branches. Bare `peal` is rejected by npm; legacy `@peal-social/peal-<os>-<arch>` packages are deprecated.
- Renaming or removing a command/flag is a major bump once 1.0.0 ships.
