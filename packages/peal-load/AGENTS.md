# Load tests (`peal-load`)

> **PARKED:** `peal-load` is currently parked (`tag:parked`, excluded from root
> scripts and CI) until ported to the Alchemy server. Server paths referenced
> below (`seed-scale.ts`, `src/app/cluster.ts`) are from the previous server.

Manual k6 + burst load tests against a seeded Postgres database and a fake
Mastodon instance (nothing reaches real platforms). Requires `peal-stacks-dev:up`,
Docker, `k6`, and OpenSSL.

## Run

1. `bun nx run peal-load:seed` creates `peal_loadscale` (any `DATABASE_URL`
   whose DB name ends in `scale`), migrates it, and seeds 10k users / 41k
   channels / 900k posts via `seed-scale.ts` (skips if posts already exist).
2. `bun nx run peal-load:serve` starts the fake platform on `127.0.0.1:443` and
   the server on `3100` (`SERVERS=3` starts three runners on `3100–3102`).
3. `bun nx run peal-load:setup` creates synthetic workspaces/channels/webhooks
   in `.local/config.json`.
4. `PROFILE=blackfriday bun nx run peal-load:api` runs `k6/api-mix.ts` (`smoke`,
   `steps`, `blackfriday`, `flat`), writing `.local/api.csv` and 30 s summaries.
5. `bun nx run peal-load:burst` schedules `POSTS` (1,229) posts `LEAD` (3)
   minutes ahead and measures publish lateness and fake peak RPS.

## Safety & interpretation

- **Database guard:** Runs insert tens of thousands of future posts/jobs. Never
  point at the dev database — every script rejects DB names not ending in
  `scale`. Drop the DB when done or reuse it.
- **Isolation:** Stop `serve` before running server tests on the same machine
  (shared Postgres). Load servers raise `PEAL_API_REQUESTS_PER_MINUTE` and set
  `PEAL_OUTBOUND_ALLOWED_HOSTS=127.0.0.1` — load runs only. Keep `.local/`
  git-ignored.
- **Entity residency (`maxResidentEntities`):** A burst right after a collection
  or token sweep that touches more channels than `maxResidentEntities`
  (`src/app/cluster.ts`) stalls until gates idle (~10 min; at default 10k,
  collections held a burst 23 min on 2026-11-26). Re-test bursts after changing
  limits or gates.
- **Reading numbers:** Seeded channels fail decryption before external calls but
  still open gates (first hour post-seed is worst case). Compare runs on the
  same machine and record hardware; laptop cores are much faster than prod. Fake
  latency defaults to `FAKE_LATENCY_MS` (250 ms). Reference thresholds: 99.961%
  non-5xx, 64 ms median.
