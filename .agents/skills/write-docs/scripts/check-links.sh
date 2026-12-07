#!/usr/bin/env bash
# Run the full Peal documentation validation suite:
#   - peal-contract OpenAPI generation (unless --skip-generate)
#   - blume validate --strict (internal links, anchors, frontmatter)
#   - blume check --strict --isolated (MDX / Astro / TS typecheck)
#   - french-typography.ts --check (French spacing & punctuation)
#   - bun test scripts (parity, redirects, samples, external-docs, seo-guardrails,
#     plus env-vars / rss-and-llms tests when present)
#   - single-source generator drift checks (--check) when present
#   - rejected meta-prose sweep
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: check-links.sh [options]

Runs the full Peal documentation validation suite in packages/peal-docs/.

Options:
  --skip-generate    Skip `bun nx run peal-contract:generate` before checking
  --skip-prose       Skip the rejected meta-prose grep sweep
  -h, --help         Show this help message and exit
EOF
}

skip_generate=0
skip_prose=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --skip-generate)
      skip_generate=1
      shift
      ;;
    --skip-prose)
      skip_prose=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

repo_root="$(git rev-parse --show-toplevel)"
docs_dir="$repo_root/packages/peal-docs"

if [ ! -d "$docs_dir" ]; then
  echo "Expected packages/peal-docs at $docs_dir" >&2
  exit 1
fi

run_step() {
  local label="$1"
  shift
  printf '\n==> %s\n' "$label"
  "$@"
}

if [ "$skip_generate" -eq 0 ]; then
  run_step "Generate OpenAPI contract (peal-contract:generate)" \
    bun nx run peal-contract:generate
fi

run_step "Blume strict validation (links, anchors, frontmatter)" \
  bash -c "cd \"$docs_dir\" && bunx blume validate --strict"

run_step "Blume strict typecheck (isolated)" \
  bash -c "cd \"$docs_dir\" && bunx blume check --strict --isolated"

run_step "French typography check" \
  bash -c "cd \"$docs_dir\" && bun scripts/french-typography.ts --check"

run_step "Docs test suite (parity, redirects, samples, external-docs, seo-guardrails)" \
  bash -c "cd \"$docs_dir\" && bun test scripts"

for gen_script in \
  "$docs_dir/scripts/generate-references.ts" \
  "$docs_dir/scripts/generate-llms.ts" \
  "$docs_dir/scripts/sync-changelog.ts"; do
  if [ -f "$gen_script" ]; then
    run_step "Generator drift check ($(basename "$gen_script") --check)" \
      bash -c "cd \"$docs_dir\" && bun \"$gen_script\" --check"
  fi
done

if [ "$skip_prose" -eq 0 ]; then
  printf '\n==> Rejected meta-prose & fluff sweep\n'
  if grep -rnE \
    "This page (introduces|covers|explains|starts)|In this (guide|page),? we|rest of this page|seamlessly|effortlessly|best-in-class" \
    "$docs_dir/docs" --include="*.mdx"; then
    echo "Found rejected meta-prose or marketing fluff in packages/peal-docs/docs/." >&2
    exit 1
  else
    echo "No rejected meta-prose found."
  fi
fi

printf '\nAll Peal documentation checks passed.\n'
