# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** AI-native growth and marketing teams, along with engineers, running combined human and AI-agent workflows across social publishing, paid advertising, and analytics.
- **Secondary:** Marketing agencies managing multiple client workspaces with external review/connect links, and lean founders or creators running social and paid acquisition without per-seat SaaS overhead.

## Product Purpose

Peal is **an open-source marketing platform for teams and agents**, covering **Social Media**, **Ads**, and **Analytics** today.

It exists so teams and their AI agents do not have to glue together separate scheduling tools, ad managers, brittle scripts, and unmanaged agent credentials. Success means a team connects its social accounts, ad accounts, and AI agents (via Remote MCP, CLI, or typed SDKs) and safely ships posts, inspects unblended organic and paid analytics, and reviews/approves ad spend changes in one auditable place.

## Positioning

One open-source, typed marketing control plane (`AGPL-3.0-only` core with `Apache-2.0` SDKs, schemas, and agent skills) that pairs an AI-native 18-tool Remote MCP/OpenAPI 3.1 surface with structural human-in-the-loop safety invariants: draft-only keys cannot publish, agents can read performance, draft and schedule posts, and propose typed Meta and Google Ads **Change Sheets**, while real ad spend approvals, spending limit changes, billing, and unapproved YouTube or TikTok Direct Posts strictly require an authenticated human session (`403 HumanSessionRequired`) and support rollback. Flat USD workspace pricing with zero per-seat fees on Peal Cloud, or 2-container Docker self-hosting (`peal` + `postgres:18`).

## Operating Context

- **Surfaces:** Public marketing, pricing, documentation, changelog, and engineering blog (`packages/site`, Astro 7) plus the authenticated control-plane web application (`packages/app`, Effect UI + Vite 8) accessed via `https://app.peal.social/login`.
- **Agent & Developer Channels:** Streamable HTTP Remote MCP (`https://api.peal.social/api/mcp`, RFC 9728 OAuth 2.1 discovery or Bearer API key), official CLI (`@peal-social/cli`), Apache-2.0 TypeScript (`@peal-social/sdk`) and Python (`peal-social`) SDKs generated from OpenAPI 3.1, Standard Webhooks (HMAC-SHA256), and Agent Skills (`@peal-social/skills`, `SKILL.md`), connected from Claude, Cursor, Codex, VS Code, OpenCode, or any other app that supports MCP.
- **Agency Workflows:** Zero-login client approval links (`/review/:token`) with audit trail and zero-password client OAuth connect links (`/connect/:token`).

## Capabilities and Constraints

- **Current Core Scope (for now):** Social Media (8 networks: LinkedIn, X, Instagram, Facebook Pages, TikTok, YouTube, Threads, Bluesky), Paid Ads (Meta Ads & Google Ads API v26), and Analytics (organic and paid metrics strictly unblended, with explicit attribution windows). Expansion beyond Social, Ads, and Analytics is an open future direction—do not claim unshipped marketing pillars.
- **Pre-Flight & Media Guarantees:** Platform-specific pre-flight validation (character caps, thread depth, LinkedIn PDF limits, X `$0.20` link guardrail) and zero-recompression direct S3/R2 uploads (`50 MB` images, `100 MB` PDFs, up to `1 GB` videos in storage; `100 MB`–`1 GB` per network at publish).
- **Structural Safety Invariants:** Sensitive mutations (`ApproveAdChange`, `RejectAdChange`, `RollbackAdChange`, `ConfigureAdAccountWrites`, `CancelSubscription`, `RemovePaymentMethod`, `EraseWorkspace`) are omitted from Remote MCP and rejected with HTTP `403 HumanSessionRequired` for non-human tokens. YouTube uploads/publishes always require explicit human approval, adhering to the Google API Services User Data Policy (Limited Use).
- **Commercial & Repo Constraints:** English-only, USD-only. Flat USD tiers (`$0` Self-hosted AGPL-3.0, `$0/mo` Free, `$29/mo` Pro, `$49/mo` Agency, `$99/mo` Scale) with zero per-seat fees. Licensing split: `AGPL-3.0-only` core vs `Apache-2.0` for `packages/shared`, `packages/skills`, and external Fern SDKs. Public repository uses synthetic data only and **never names competitors anywhere**.

## Brand Commitments

- **Name & Motto:** **Peal** — _"Turn agents into marketers."_ Open-source marketing platform for teams and agents to publish posts, run ads, and see what works.
- **Tone:** Plain, warm, and direct. Written to "you", about what you can do. Every claim is checked in the code first. See the Voice section of `DESIGN.md`.
- **Canonical Links & Assets:** Brand mark at `.github/logo/peal-mark.svg` and `packages/ui/src/tokens/peal-mark.ts`; GitHub at `https://github.com/peal-social/peal`; Discord community at `https://discord.gg/VBZ5pPT9ss`; webapp login at `https://app.peal.social/login`; interactive demo at `https://app.peal.social/demo`; Remote MCP at `https://api.peal.social/api/mcp`.

## Evidence on Hand

- **Real, verified artifacts in repo:** 8-network platform specs & media limits (`packages/shared`), pricing rate card (`packages/shared`, `packages/ui/src/marketing`), OpenAPI 3.1 contract (`packages/sdk/fern/openapi/openapi.json`), curated 18-tool Remote MCP definition (`packages/domain/src/Apis.api.ts`), 20 Z3 SMT formal proof suites (`packages/domain/prove/`), 9 TLA+ concurrency models (`packages/server/tla/`), 9 Tear concurrent worker models (`packages/server/test/*.tear.ts`), self-hosting 2-container `docker-compose.yaml` & `SELF_HOST.md`, documentation & changelog (`packages/site/src/content/`), and public GitHub/Discord links.
- **Explicit Absences (never fabricate):** No customer testimonials, customer logos, case studies, press quotes, or customer performance benchmarks exist yet. Do not invent or re-introduce placeholder testimonials, quotes, or logos.

## Product Principles

1. **Human sovereignty over spend and irreversible publishes:** Agents accelerate research, drafting, validation, and Change Sheet proposals, while humans explicitly approve real ad spend mutations, YouTube publishes, and destructive workspace actions.
2. **One contract across humans and agents:** Web UI, HTTP API, CLI, Apache-2.0 SDKs, and Remote MCP share the same typed domain model. Network rules are checked in the composer and by `POST /v1/posts/validate`, not when a post is created through the API.
3. **Radical transparency and zero lock-in:** Flat USD pricing with zero per-seat tax, unblended organic vs. paid analytics with explicit attribution windows, and first-class 2-container AGPL-3.0 self-hosting.
4. **Truth over filler:** Ship only verified product facts, specs, and synthetic telemetry examples; never fabricate social proof or name competitors.
