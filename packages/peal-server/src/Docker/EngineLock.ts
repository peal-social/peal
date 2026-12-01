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
 * holder that died (a deploy killed) leaves it, and the next waiter takes
 * it over. `take` waits; `give` gives it back, and a trap gives it back
 * when the script ends first.
 */
export const engineLock = (context: string) => ({
  take: [
    `lock="\${TMPDIR:-/tmp}/peal-engine-$(printf '%s' "$${context}" | tr -c 'A-Za-z0-9._-' '_').lock"`,
    'while ! mkdir "$lock" 2>/dev/null; do',
    '  holder=$(cat "$lock/pid" 2>/dev/null || true)',
    '  if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then rm -rf "$lock"; continue; fi',
    // Taken and never named (its holder died between the two): stale after a minute.
    '  if [ -z "$holder" ] && [ -n "$(find "$lock" -maxdepth 0 -mmin +1 2>/dev/null)" ]; then rm -rf "$lock"; continue; fi',
    "  sleep 1",
    "done",
    'echo "$$" > "$lock/pid"',
    "trap 'rm -rf \"$lock\"' EXIT",
  ],
  give: ['rm -rf "$lock"', "trap - EXIT"],
});
