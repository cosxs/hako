#!/bin/sh
# A release version comes only from a tag on the commit being built.
set -eu
cd "$(dirname "$0")/.."

tag=
case "${GITHUB_REF:-}" in
  refs/tags/*) tag=${GITHUB_REF#refs/tags/} ;;
  '')
    if [ -e .git ]; then
      tag=$(git describe --tags --exact-match --match 'v[0-9]*' HEAD 2>/dev/null || :)
    fi
    ;;
esac

if [ -n "$tag" ]; then
  if ! printf '%s\n' "$tag" | grep -Eq '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'; then
    echo "Expected a release tag like v1.2.3, got $tag" >&2
    exit 1
  fi
  printf '%s\n' "${tag#v}"
else
  # Keep untagged APKs below release versions, even in a shallow checkout.
  stamp=
  if [ -e .git ]; then stamp=$(git log -1 --format=%ct 2>/dev/null || :); fi
  printf '0_git%s\n' "${stamp:-0}"
fi
