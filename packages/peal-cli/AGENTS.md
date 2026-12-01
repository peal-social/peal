# peal-cli

The `peal` command over the domain models' member Apis. How it signs in and
what it prints are in
[`packages/peal-domain/README.md`](../peal-domain/README.md) ("The command
line").

- What a person or a script gets at a terminal is a list per model in
  `src/Peal.ts` (`<model>Commands`), typed against the model's Api; its
  comment says what is left out and why. What draws or seals a secret (an
  endpoint's secret, a provider's key) or needs a platform's sign-in in a
  browser stays with its HTTP route or the web app, never a command.
- Only member Apis. Never a staff or internal Api, and never the agent's
  (the web app's only). A person's own notifications are theirs:
  `notifications` acts as the signed-in person. The legal model's
  connections are read in person only (in one's own browser session),
  so `legal` is not a command: a key or a sign-in from a terminal is
  refused there.
- `out/help.txt` is generated (`bun nx run peal-cli:generate`): its test
  fails while it is stale, so a list's change regenerates it.
- Tokens from `peal login` are saved per server, mode 600, under
  `$PEAL_CONFIG_DIR`, `$XDG_CONFIG_HOME/peal` or `~/.config/peal`. Never
  print a token or a key, in output or an error.
- The tests that run the command against the whole server are the server's
  (`packages/peal-server/test/Cli.test.ts`).
