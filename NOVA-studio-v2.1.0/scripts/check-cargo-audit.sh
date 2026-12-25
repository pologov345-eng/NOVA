#!/usr/bin/env bash
set -euo pipefail

unset GITHUB_ENV GITHUB_PATH GITHUB_OUTPUT GITHUB_STATE GITHUB_STEP_SUMMARY \
  ACTIONS_RUNTIME_TOKEN ACTIONS_ID_TOKEN_REQUEST_TOKEN

lockfile="${1:-NOVA-studio-v2.1.0/src-tauri/Cargo.lock}"
if ! audit_output="$(cargo audit --file "$lockfile" --target-os macos --target-arch aarch64 2>&1)"; then
  printf '%s\n' "$audit_output"
  exit 1
fi

printf '%s\n' "$audit_output"
if grep -Fq "is yanked in registry" <<< "$audit_output"; then
  printf '%s\n' "::error::Cargo.lock still contains yanked crates; refresh the affected locked packages."
  exit 1
fi
