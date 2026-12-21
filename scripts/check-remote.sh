#!/usr/bin/env bash
# Blocks a push to any remote that isn't listed in .allowed-remotes.
# Called by .githooks/pre-push with git's own arguments: <remote name> <remote url>.
# An optional third argument names the allowlist file to use.
# Fails closed: no destination, no list or no match all mean "blocked".
set -euo pipefail

remote_name="${1:-}"
remote_url="${2:-$remote_name}"
# The night runner passes its own copy of the list as a third argument.
if [ -n "${3:-}" ]; then
  allowlist="$3"
else
  allowlist="$(git rev-parse --show-toplevel)/.allowed-remotes"
fi

if [ -z "$remote_url" ]; then
  echo "check-remote: could not tell where this push is going. Blocked." >&2
  exit 1
fi
if [ ! -f "$allowlist" ]; then
  echo "check-remote: .allowed-remotes is missing. Blocked." >&2
  exit 1
fi

while IFS= read -r pattern || [ -n "$pattern" ]; do
  case "$pattern" in
    ''|'#'*) continue ;;
  esac
  if printf '%s\n' "$remote_url" | grep -Eq -- "$pattern"; then
    exit 0
  fi
done < "$allowlist"

echo "check-remote: this remote is not in .allowed-remotes. Push blocked." >&2
echo "  To allow it, add a pattern to .allowed-remotes in a reviewed commit." >&2
exit 1
