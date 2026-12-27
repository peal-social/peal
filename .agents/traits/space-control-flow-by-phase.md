---
name: space-control-flow-by-phase
subject: The bodies of nontrivial functions, handlers and loops.
requirement: "Use a blank line between logical phases: setup, a read and the
  guard consuming it, independent validation or skip conditions, writes, and the
  final return. Separate setup from the first guard. Keep a read beside a
  guard that checks its result, then leave a blank line before the next
  independent check. Do not pad a trivial function or split an if/else pair."
purpose: The important steps should be visible before a reader has parsed every
  statement.
---
