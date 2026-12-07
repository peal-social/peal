---
title: Use cone-mode sparse checkout for fallow audit on blobless clones
author: Maxime
date: 2026-12-07
branch: ci/fallow-incremental-churn-cache
id: l-9cdbb592
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci.yml"
  - scripts/fallow-churn.ts
  - scripts/ci-checks.ts
---

In .github/workflows/ci.yml checks job, always use sparse-checkout-cone-mode: true (enumerating top-level dirs except .repos) instead of non-cone negation (!/.repos/). fallow audit --base inspects core.sparseCheckoutCone; with sparse-checkout-cone-mode: false it falls back to streaming all 40k+ .repos/ blobs through git cat-file --batch over git-remote-https, hanging until the 5-minute timeout. Cone mode drops fallow audit from 5m+ timeout to ~3.2s.
