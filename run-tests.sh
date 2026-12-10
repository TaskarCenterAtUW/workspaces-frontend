#!/usr/bin/env bash
#
# run-tests.sh — run the project's test suites and print the results.
#
# Usage:
#   ./run-tests.sh            # lint + unit (vitest) + e2e (playwright)
#   ./run-tests.sh unit       # unit tests only
#   ./run-tests.sh e2e        # e2e tests only
#   ./run-tests.sh lint       # lint only
#   ./run-tests.sh integrations   # the deployed Rapid builds (needs the network; not in the default run)
#   ./run-tests.sh --update-snapshots   # pass extra args through to playwright
#
# Exits non-zero if any selected suite fails.

set -uo pipefail
cd "$(dirname "$0")"

# --- pretty output ---------------------------------------------------------
if [ -t 1 ]; then
  BOLD=$(printf '\033[1m'); GREEN=$(printf '\033[32m'); RED=$(printf '\033[31m')
  YELLOW=$(printf '\033[33m'); DIM=$(printf '\033[2m'); RESET=$(printf '\033[0m')
else
  BOLD=""; GREEN=""; RED=""; YELLOW=""; DIM=""; RESET=""
fi

section() { printf '\n%s========== %s ==========%s\n' "$BOLD" "$1" "$RESET"; }

# --- parse args ------------------------------------------------------------
# A bare "unit" / "e2e" / "lint" selects a single suite; anything else (e.g.
# --update-snapshots) is forwarded to the playwright invocation.
SUITE="all"
PW_ARGS=()
for arg in "$@"; do
  case "$arg" in
    unit|e2e|lint|integrations) SUITE="$arg" ;;
    *) PW_ARGS+=("$arg") ;;
  esac
done

run_lint=false; run_unit=false; run_e2e=false; run_integrations=false
case "$SUITE" in
  all)  run_lint=true; run_unit=true; run_e2e=true ;;
  lint) run_lint=true ;;
  unit) run_unit=true ;;
  e2e)  run_e2e=true ;;
  integrations) run_integrations=true ;;
esac

lint_status="skipped"; unit_status="skipped"; e2e_status="skipped"; integrations_status="skipped"

# --- lint ------------------------------------------------------------------
if $run_lint; then
  section "Lint (eslint)"
  # Lint the entire codebase, as CI's `npm run lint` does. eslint.config.mjs
  # enforces semicolons and no trailing commas in test/ only.
  if npx eslint .; then
    lint_status="${GREEN}passed${RESET}"
  else
    lint_status="${RED}failed${RESET}"
  fi
fi

# --- unit ------------------------------------------------------------------
if $run_unit; then
  section "Unit tests (vitest)"
  if npx vitest run; then unit_status="${GREEN}passed${RESET}"; else unit_status="${RED}failed${RESET}"; fi
fi

# --- e2e -------------------------------------------------------------------
if $run_e2e; then
  section "E2E tests (playwright)"
  printf '%sStarts a dev server and runs browser tests; this can take a few minutes.%s\n' "$DIM" "$RESET"
  if npx playwright test ${PW_ARGS[@]+"${PW_ARGS[@]}"}; then e2e_status="${GREEN}passed${RESET}"; else e2e_status="${RED}failed${RESET}"; fi
fi

# --- integrations ----------------------------------------------------------
if $run_integrations; then
  section "Editor integrations (playwright)"
  printf '%sOpens the edit page with the Rapid builds deployed to dev, stage and prod.%s\n' "$DIM" "$RESET"
  if npm run --silent test:integrations -- ${PW_ARGS[@]+"${PW_ARGS[@]}"}; then integrations_status="${GREEN}passed${RESET}"; else integrations_status="${RED}failed${RESET}"; fi
fi

# --- summary ---------------------------------------------------------------
section "Summary"
printf '  %-26s %b\n' "Lint (eslint)" "$lint_status"
printf '  %-26s %b\n' "Unit tests (vitest)" "$unit_status"
printf '  %-26s %b\n' "E2E tests (playwright)" "$e2e_status"
printf '  %-26s %b\n' "Editor integrations" "$integrations_status"
printf '%sTip: e2e tests follow the @test outlines, so a new e2e failure usually means the code and its outline disagree.%s\n' "$DIM" "$RESET"

# Exit non-zero if any selected suite failed.
if printf '%s%s%s%s' "$lint_status" "$unit_status" "$e2e_status" "$integrations_status" | grep -q "failed"; then
  exit 1
fi
exit 0
