# Peal Production Account Workload Model

This model translates measured server throughput (`req/s`, concurrent connections, and publishing bursts) into **parallel active accounts** so capacity numbers for `peal-production` (Scaleway Dedibox Start-2-L: Xeon D-1531 6C/12T, 32 GiB RAM, 2× 250 GB SATA SSD RAID1, 300 Mbps bandwidth) are explicit and auditable.

## Unit of Scale: 1 Parallel Active Account

One **parallel active account** represents a live, actively-working user session or automation client on a workspace (average **5 connected social accounts** per workspace):

| Traffic Profile | Composition per Active Account | Request Rate / Account | Open Connections / Account |
| --- | --- | --- | --- |
| **A. Interactive Web User** (dashboard open in browser) | 1 initial SSR/page load every 5 min + 6 Domain RPC reads/mutations per min (posts list, calendar, composer validation, media list, social account roster, notifications) + 1–2 WebSocket live-read streams | **0.10 req/s** (6 req/min) | **2 WebSockets** |
| **B. API / Automation Tenant** (CI, n8n, MCP, custom script) | 12 API/MCP requests per min (list posts, validate post length/media, check workspace/usage, create/update/schedule posts, read audit logs) | **0.20 req/s** (12 req/min) | **0 WebSockets** |
| **C. Blended Launch Account (70% Web + 30% API/Automation)** | Weighted average across active concurrent accounts | **0.13 req/s** (7.8 req/min) | **1.4 WebSockets** |

### Secondary / Fan-out Multipliers (per 100 Active Accounts)
- **Top-of-the-minute publishing burst**: Assume 5% of workspaces schedule a post on the same popular UTC minute (e.g. `:00` or `:30`), hitting 3 connected social accounts each = **15 `SendTarget` executions / minute** per 100 active accounts (~0.25 targets/s sustained, spikey at `:00`).
- **Short-link (`peal.link`) click traffic**: Assume published posts drive **2–5 click redirects/s per 100 active accounts** (burstier during viral posts; untraced in OTel).
- **Public marketing + docs + blog traffic**: Modeled separately as anonymous edge traffic (`peal.social`, `peal.social/blog`, `docs.peal.social`, `app.peal.social/login`).

## Conversion Formulas

Given a measured **safe sustained API+RPC throughput** $R_{\text{safe}}$ (req/s at 2–3× headroom under every SLO):

- **Concurrent Active Accounts (Blended)**:
  $$\text{Active Accounts} = \left\lfloor \frac{R_{\text{safe}}}{0.13} \right\rfloor$$
- **Concurrent Heavy API Tenants (at 12 req/min each)**:
  $$\text{API Tenants} = \left\lfloor \frac{R_{\text{safe}}}{0.20} \right\rfloor$$
- **Total Registered Workspaces Supported** (assuming 10% concurrency ratio at peak hour, i.e. 1 in 10 registered accounts active simultaneously):
  $$\text{Total Workspaces} \approx 10 \times \text{Active Accounts}$$

## Headroom & Launch Safety Bands

- **Safe Launch Capacity**: Highest load where ALL pass/fail budgets hold with **>= 2× headroom** (CPU < 50–60%, free+reclaimable RAM > 25%, Postgres backends < 60/100, p95 < 500 ms, 0% 5xx, 0 collector drops, projected Axiom ingest < 60% of 100 GB/mo).
- **SLO Knee**: First load where latency inflection occurs or any warning budget is crossed (p95 > 500 ms, CPU > 70%, Postgres connections > 70/100, or Axiom > 83 MB/h).
- **Hard Breaking Cliff**: First load causing 5xx > 0.1%, timeouts (`status=0`), p95 > 2s, OOM kills, Postgres `max_connections` exhaustion, deadlocks, or OTel collector drops.
