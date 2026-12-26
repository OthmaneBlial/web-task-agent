#!/usr/bin/env bash
# Runs inside action.yml. Inputs come through the environment so a file name can't inject shell code.
set -uo pipefail
out="$(mktemp -d "${RUNNER_TEMP:-/tmp}/report-check.XXXXXX")"
args=(--html "$out/check.html" --json "$out/check.json" --markdown "$out/check.md")
if [ -n "${FAIL_ON:-}" ]; then args+=(--fail-on "$FAIL_ON"); fi
report="$REPORT"
case "$report" in -*) report="./$report" ;; esac
node "$ACTION_PATH/dist/entrypoint.js" check "$report" "${args[@]}"
status=$?
if [ -f "$out/check.md" ]; then cat "$out/check.md" >> "$GITHUB_STEP_SUMMARY"; fi
{
  echo "html=$out/check.html"
  echo "json=$out/check.json"
} >> "$GITHUB_OUTPUT"
exit "$status"
