# peal-ai

Peal's AI processes on `@alchemy.run/ai`: the agent and the writing tasks
(`<Noun>.process.ts`), the language models they run on (`Models.ts`) and
the harness of their sessions (`Harness.ts`), which the server runs
(`packages/peal-server/src/Assistant/`, `src/Agent/`).

- `@alchemy.run/ai` and `@alchemy.run/pi` are not on Alchemy's registry
  yet: they are built from Alchemy's sources at the pinned commit into
  `vendor/alchemy-ai/` (`scripts/alchemy-ai-tarballs.ts`, moved by
  `scripts/upstream-builds.ts`). Never edit the tarballs.
- A model package never depends on this one: what a model needs of a
  process is a port it declares (the agent's `Sessions`, the assistant's
  models), implemented in the server over this package.
- A process mentions only the members it needs, and each mention is built
  in its own model's host context (`Hosts.ts`): one context holds one
  model's internals, so a process that mentions two models would find only
  one.
- A session acts with its person's permissions read again on each call
  (the server's `AgentSession`), and changes nothing without the person's
  approval in their own session.
- Nothing of a prompt, an answer or a key is logged or put on a span.
  Tests never call a real provider: they run scripted models in memory
  (`test/InMemory.test.ts`).
- Sessions run in the server's own process, in memory or in the SQLite
  file `PEAL_AI_SESSIONS_FILE` names, not on the cluster: neither harness
  keeps a conversation in an entity's storage yet.
