---
title: "A server that lost its database learns it from its own fence, because domain commands hide why they failed"
author: Maxime
date: 2026-12-31
branch: t3/opus-high-phase-0-single-writer-fencing
cost: { minutes: 1, tokens: 5857 }
id: l-95c4c5cd
scope: repo
status: active
src: agent
touches:
  - packages/server/src/workers/PostDispatchWorker.ts
  - packages/server/src/runtime/PostgresClusterRuntime.ts
  - packages/server/src/db/OperationalStorePostgres.ts
  - packages/server/src/workers/JobSlots.ts
---

## Decided
- The server that started last owns the database. Each server claims a number at startup and checks it inside every transaction that writes domain state or leases jobs, because a check outside that transaction can pass just before another server takes over.
- The fence remembers that it was refused, and workers ask it, because the domain API turns every undeclared failure into one generic defect. Matching the error a command returns would never recognise a takeover, and per-job isolation would log it and go on to the next post.
- The dispatcher asks before it stores the publish fingerprint, not after, because an unconfirmed fingerprint makes the next server report a post that was never sent as possibly live.
- A worker that writes directly to PostgreSQL without a claim dies instead of skipping the check, because skipping would quietly bring back two writers.

## Tried and ruled out
- Claiming with only an upsert of the row. PostgreSQL lets new shared row locks join the ones the upsert waits for, so 24 busy writers kept it waiting past a 5 second timeout in every try. Taking an exclusive table lock first queues fairly.
- Racing the server's own end against its shutdown. The interrupted server won the race and the process reported an interruption (exit 130) instead of the takeover.
- Sending the rows of a write as arrays. The driver escapes every quote of an array, so storing a view of 4 MB took 43 ms instead of 18 ms, longer than the transaction it was meant to replace.
- A long-lived session advisory lock, because a pooler or a dropped connection releases it without the server noticing.

## Watch out
- Two complete servers on one database in a test now fence each other. Start the one that must write last, and open connections that only look at the database without a claim.
- A container that restarts on its own claims the database again, so two that share one take turns stopping each other until one is removed.
- A test that waits for a short quiet period can look before policies have finished. Wait until no callback, inbox or outbox rows are left, as the double-fire tests now do.
- A write that is one statement commits by itself, so failing after it is too late. The statement must carry the condition, or a fenced server writes and only then reports it.

## In the code:
- `packages/server/src/db/WriterFence.ts` (`makeWriterFenceLayer`, `haltIfFenced`, `requireWriterFence`, `runUntilFenced`), table `peal_writer`
- `packages/server/test/support/postgres-writer.ts` (`makePostgresWriterLayer`, `WriterFenceClaimed`, `WriterFenceOpen`)
- `packages/server/test/writer-fence-postgres.test.ts`
