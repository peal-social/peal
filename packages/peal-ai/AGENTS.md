# peal-ai

Peal's AI processes on `@alchemy.run/ai`: the agent and writing tasks (`<Noun>.process.ts`), language models (`Models.ts`) and session harness (`Harness.ts`), run by `peal-server` (`src/Assistant/`, `src/Agent/`).

- **No model imports `peal-ai`:** models declare ports (`Sessions`, assistant models) implemented in `peal-server` over this package.
- **Single-model host context (`Hosts.ts`):** a process mentions only the members it needs, and each mention must be built in its own model's host context — one context holds only one model's internals, so mentioning two models in one context finds only one.
- **Permissions & approval:** a session re-reads the person's permissions on every call (`AgentSession` in `peal-server`) and never mutates state without explicit user approval in their own session.
- **Privacy & tests:** never log or attach prompts, answers or keys to spans. Tests never call live providers; they run scripted in-memory models (`test/InMemory.test.ts`).
- **Session runtime:** sessions run in the server process (in memory or in the SQLite file named by `PEAL_AI_SESSIONS_FILE`), not on Effect Cluster entity storage yet.
