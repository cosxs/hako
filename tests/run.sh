#!/bin/sh
# Render native documents, compare to the expected JSON and check with sing-box.
# Usage: tests/run.sh [--update] [case...]
UCODE=${UCODE:-ucode}
if [ -z "${SING_BOX:-}" ] && [ -x /usr/libexec/hako/sing-box ]; then
  SING_BOX=/usr/libexec/hako/sing-box
fi
SING_BOX=${SING_BOX:-sing-box}

ROOT=$(cd "$(dirname "$0")/.." && pwd)
CASES="$ROOT/tests/cases"
RESOURCES="$ROOT/package"

update=0
if [ "$1" = "--update" ]; then
  update=1
  shift
fi

for command in "$UCODE" "$SING_BOX"; do
  if ! command -v "$command" > /dev/null 2>&1; then
    echo "run.sh: $command not found" >&2
    exit 2
  fi
done

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM

# JSON with sorted keys, so the order of fields does not matter
normalize() {
  "$UCODE" -e '
    const fs = require("fs");
    function sorted(value) {
      if (type(value) == "array")
        return map(value, sorted);
      if (type(value) != "object")
        return value;
      const result = {};
      for (let key in sort(keys(value)))
        result[key] = sorted(value[key]);
      return result;
    }
    printf("%.J\n", sorted(json(fs.readfile(ARGV[0]))));
  ' "$1"
}

show_diff() {
  if command -v diff > /dev/null 2>&1; then
    diff -u "$1" "$2"
  else
    cmp "$1" "$2"
  fi
}

generate() {
  localconf=$(mktemp -d "$TMP/stage.XXXXXX") || return 1
  cp -R "$1/." "$localconf/"
  mkdir -p "$localconf/.uci"
  templates=
  if [ "$1" = "$CASES/default" ]; then templates="$RESOURCES/template"; fi
  HAKO_PASSWD="$ROOT/tests/passwd" "$UCODE" "$ROOT/tests/render.uc" "$localconf" "$templates" > "$2" || return 1

  # sing-box reads the local rule sets, which may not be installed
  rm -rf "$TMP/sing-box"
  mkdir -p "$TMP/sing-box"
  sed "s|\"/usr/share/hako/rule-set/|\"$RESOURCES/rule-set/|" "$2" > "$TMP/sing-box/config.json"
  "$SING_BOX" check -c "$TMP/sing-box/config.json" -D "$TMP/sing-box"
}

run_generate() {
  generate "$CASES/$1" "$TMP/$1.json" || return 1
  check_json "$CASES/$1" "$TMP/$1.json"
}

# compare a generated config with expected.json of a case
check_json() {
  dir="$1"
  out="$2"

  # stored indented with spaces, as the sources are
  if [ "$update" = 1 ]; then
    awk '{ n = match($0, /^\t+/) ? RLENGTH : 0; s = ""; for (i = 0; i < n; i++) s = s "  "; print s substr($0, n + 1) }' \
      "$out" > "$dir/expected.json"
    return 0
  fi

  [ -f "$dir/expected.json" ] || { echo "  no expected.json" >&2; return 1; }
  normalize "$dir/expected.json" > "$TMP/expected.norm" &&
    normalize "$out" > "$TMP/actual.norm" || return 1
  cmp -s "$TMP/expected.norm" "$TMP/actual.norm" ||
    { show_diff "$TMP/expected.norm" "$TMP/actual.norm" >&2; return 1; }
}

if [ $# = 0 ]; then
  # The native editor also runs on the host with ucode and an isolated UCI directory.
  mkdir -p "$TMP/editor/.uci" || exit 1
  cp "$CASES/default/hako" "$TMP/editor/hako" || exit 1
  HAKO_CONFDIR="$TMP/editor" HAKO_SAVEDIR="$TMP/editor/.uci" HAKO_TEMPLATE_DIR="$RESOURCES/template" \
    "$UCODE" "$ROOT/tests/native-editor.uc" || exit 1
  for dir in "$CASES"/*/; do
    dir=${dir%/}
    set -- "$@" "${dir##*/}"
  done
fi

failed=0
for name in "$@"; do
  if [ ! -f "$CASES/$name/hako" ]; then
    echo "FAIL $name: no such case"
    failed=$((failed + 1))
    continue
  fi

  if run_generate "$name"; then
    echo "ok   $name"
  else
    echo "FAIL $name"
    failed=$((failed + 1))
  fi
done

if [ "$failed" != 0 ]; then
  echo "$failed failed"
  exit 1
fi
