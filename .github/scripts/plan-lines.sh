#!/usr/bin/env bash
# Reads `alchemy plan` or `alchemy drift` output on stdin and prints only the
# summary line and the action planned for each resource. Resource properties can
# hold credentials, so comments, issues and job summaries publish these lines and
# nothing else.
set -euo pipefail

sed -E $'s/\x1b\\[[0-9;?]*[ -/]*[@-~]//g' \
  | sed -E 's/^\[[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}\][[:space:]]+[A-Z]+:[[:space:]]*//' \
  | { grep -oE '^(Plan:[[:space:]]+(no (changes|resources)|[0-9]+ [a-z0-9 ,]+)$|\[[A-Za-z0-9_./-]+\][[:space:]]+(create|update|adopted|replace|delete|orphaned|unchanged|noop|drifted|missing|skipped|unbind|run|drop)( \(renamed from [A-Za-z0-9_./, -]+\))?)' || true; }
