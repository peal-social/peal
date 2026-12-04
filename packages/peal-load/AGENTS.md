# peal-load

Parked (`tag:parked` — excluded from root scripts and CI) k6 + burst load-testing harness.

## Operational caveats

- Stop `serve` before running server tests on the same machine (shared Postgres). Keep `PEAL_OUTBOUND_ALLOWED_HOSTS=127.0.0.1` and raised rate limits strictly for load runs.
- **`maxResidentEntities` stall trap:** A burst immediately after a collection/token sweep touching more accounts than `maxResidentEntities` stalls until gates idle (~10m; observed 23m at 10k accounts on 2026-11-26) — re-test bursts after changing limits or gates.
- Compare benchmarks only on identical hardware; the first hour post-seed is worst case (decryption fails after opening gates).
