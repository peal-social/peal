---
title: Avoid Z3 symbolic path explosion on multi-network Modes schema
author: Maxime
date: 2026-12-05
branch: feat/ads-d8-microsoft-ads
id: l-3aa93784
scope: repo
status: active
src: agent
touches:
  - packages/peal-domain/ads/src/Mode.ts
  - packages/peal-domain/ads/test/Ceiling.authorization.prove.test.ts
---

In @alchemy.run/domain Prove, modeling Modes as a Schema.Struct of N Schema.Literals fields causes symbolic decoding of yield* CurrentModes to enumerate 3^N paths (with 9 ad networks, 3^9 = 19,683 > 4,096 path cap, failing Ceiling.authorization.prove.test.ts). Keep Modes as Schema.Record(Schema.String, Mode).pipe(Schema.refine(isModes)) so ast.indexSignatures.length === 1 yields a single symbolic record (identical TS type and JSON wire format), combine the network trait + mode check in spends(modes, network), and mark spends opaque in Ceiling.authorization.prove.test.ts. That keeps the full 4-invariant AllowSpending proof passing in ~4.8s across all 9 networks.
