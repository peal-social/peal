/**
 * Bash lines that take and give back the deploying machine's lock on one
 * Docker context, named by the variable `context` holds: while one command
 * of a deploy sends to a server's engine or prunes it, every other one
 * waits. A deploy runs its commands side by side, and two big image loads
 * sent together over the SSH tunnel to production broke (one cut by a
 * broken pipe after 13 minutes, then containerd refusing to commit a blob
 * while two loads and the prune ran together, 2026-12-01); one at a time,
 * each loaded in about three minutes.
 *
 * The lock is a folder under `$TMPDIR` holding its holder's process id: a
 * holder that died (a deploy killed) leaves it, and a waiter takes it
 * over. `take` waits; `give` gives it back, and a trap gives it back when
 * the script ends first.
 *
 * Only the holder and a waiter taking over a dead holder's lock remove it,
 * and a waiter must never remove a lock another deploy has just taken.
 * Two rules make sure of that:
 *
 * - A waiter removes the lock only when, after finding its holder dead, the
 *   folder still names that holder. Between reading the id and finding the
 *   process gone, that holder may have given the lock back and another
 *   deploy taken it. A dead holder cannot remove its own folder any more,
 *   so a folder that still names it is the dead one.
 * - Only one waiter at a time looks at the holder, inside a second folder,
 *   `<lock>.takeover`. Two waiters that both found the same holder dead
 *   would otherwise each remove the lock, and the second would remove the
 *   one the first had just taken.
 *
 * A rename takeover would not be safe either: a waiter moving the folder
 * aside may move a lock another deploy took a moment earlier, and in sh it
 * cannot put that lock back without racing whoever made a new one.
 *
 * A waiter inside the takeover gives the takeover folder back from its
 * trap. Only a waiter killed outright inside those few commands leaves
 * that folder behind, and it is cleared after a minute, as is a lock taken
 * and never named (its holder died between the two). Clearing a stale
 * takeover folder is itself a check then a remove: two waiters could clear
 * it together and both enter. That needs a waiter killed outright inside
 * the takeover, a dead holder and a stall of more than a minute between
 * the check and the remove. Only a kernel lock (`flock`, which macOS has no
 * command for) would close it.
 *
 * Each trap is dropped before its folder is removed: a signal between the
 * two would otherwise run the trap after the remove, on a folder another
 * deploy may have made by then. A wait says once, on stderr, which lock
 * and which holder it waits for, so a wait that never ends (a holder's id
 * reused, a `TMPDIR` it cannot write) shows in the deploy's output.
 */
export const engineLock = (context: string) => ({
  take: [
    `lock="\${TMPDIR:-/tmp}/peal-engine-$(printf '%s' "$${context}" | tr -c 'A-Za-z0-9._-' '_').lock"`,
    'stale() { [ -n "$(find "$1" -maxdepth 0 -mmin +1 2>/dev/null)" ]; }',
    'lock_waited=""',
    'while ! mkdir "$lock" 2>/dev/null; do',
    '  if [ -z "$lock_waited" ]; then',
    '    echo "Waiting for $lock, held by process $(cat "$lock/pid" 2>/dev/null || echo unknown)" >&2',
    "    lock_waited=1",
    "  fi",
    '  if mkdir "$lock.takeover" 2>/dev/null; then',
    "    trap 'rm -rf \"$lock.takeover\"' EXIT",
    '    holder=$(cat "$lock/pid" 2>/dev/null || true)',
    '    if [ -n "$holder" ]; then',
    '      if ! kill -0 "$holder" 2>/dev/null && [ "$(cat "$lock/pid" 2>/dev/null || true)" = "$holder" ]; then rm -rf "$lock"; fi',
    '    elif stale "$lock"; then',
    '      rm -rf "$lock"',
    "    fi",
    "    trap - EXIT",
    '    rm -rf "$lock.takeover"',
    '    if [ ! -e "$lock" ]; then continue; fi',
    '  elif stale "$lock.takeover"; then',
    '    rm -rf "$lock.takeover"',
    "  fi",
    "  sleep 1",
    "done",
    'echo "$$" > "$lock/pid"',
    "trap 'rm -rf \"$lock\"' EXIT",
  ],
  give: ["trap - EXIT", 'rm -rf "$lock"'],
});
