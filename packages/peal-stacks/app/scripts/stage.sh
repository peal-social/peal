#!/bin/sh
# Runs `alchemy <command>` on this checkout's own stage, unless --stage or
# ALCHEMY_STAGE names one: live_<user>_<checkout folder>, or
# dev_<user>_<checkout folder> for `alchemy dev`. Every worktree gets its
# own stage, so stages on this machine never touch each other
# (alchemy.run/environments/worktrees). Stage names are lowercase.
set -eu
# What the deploy writes for an image is readable by every user, whatever
# the operator's umask (alchemy.run.ts says why).
umask 022
command="$1"
shift
prefix=live
if [ "$command" = dev ]; then prefix=dev; fi
checkout=$(basename "$(git rev-parse --show-toplevel)")
user=${USER:-unknown}
stage=$(printf '%s_%s_%s' "$prefix" "$user" "$checkout" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_\n-' '-')
case " $* " in
  *" --stage "*) exec alchemy "$command" "$@" ;;
esac
exec alchemy "$command" --stage "${ALCHEMY_STAGE:-$stage}" "$@"
