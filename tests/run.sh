#!/bin/sh
# Regression tests of the config generator and the migration.
#
# Usage: tests/run.sh [--update] [case...]
#
# Each directory in tests/cases holds the UCI files of a router: hako, the
# settings of the device, and hako_<name>, the profiles; subscriptions/
# holds the downloaded subscriptions, subscriptions/<profile>/<subscription>.json.
# A case named migrate-* runs migrate.uc on them and compares hako with
# "expected", and a profile with "expected_<package>" when there is one; any
# other runs generate.uc. Either way the generated config is compared with
# "expected.json", when there is one for a migration, and has to pass
# "sing-box check".
# --update writes the expected files from the current output instead.
#
# UCODE and SING_BOX override the commands, which default to the ones in PATH.

UCODE=${UCODE:-ucode}
SING_BOX=${SING_BOX:-sing-box}

ROOT=$(cd "$(dirname "$0")/.." && pwd)
CASES="$ROOT/tests/cases"
SCRIPTS="$ROOT/hako/files/ucode"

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

# the shared modules, imported as hako.<name> as they are once installed
mkdir -p "$TMP/lib"
ln -s "$SCRIPTS" "$TMP/lib/hako"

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

# run a script of Hako on the UCI files in a directory, with its own
# directory for uncommitted changes, on a router whose dnsmasq runs as uid 453
hako() {
  HAKO_CONFDIR="$1" HAKO_SAVEDIR="$1/.uci" HAKO_SUBSCRIPTION_DIR="$1/subscriptions" \
    HAKO_ROOT="$1/data" HAKO_TEMPLATE_DIR="$ROOT/hako/files/template" HAKO_PASSWD="$ROOT/tests/passwd" "$UCODE" -L "$TMP/lib/*.uc" "$SCRIPTS/$2"
}

# generate the config of a UCI directory into a file and check it
generate() {
  localconf=$(mktemp -d "$TMP/stage.XXXXXX") || return 1
  cp -R "$1/." "$localconf/"
  mkdir -p "$localconf/.uci"
  hako "$localconf" native-migrate.uc || return 1
  if ! hako "$localconf" generate.uc > "$2" 2> "$2.err"; then
    cat "$2.err" >&2
    return 1
  fi

  # warnings are not failures, but worth seeing
  if [ -s "$2.err" ]; then
    sed 's/^/  /' "$2.err" >&2
  fi

  # sing-box reads the local rule sets, which may not be installed
  rm -rf "$TMP/sing-box"
  mkdir -p "$TMP/sing-box"
  sed "s|\"/usr/share/hako/rule-set/|\"$ROOT/hako/files/rule-set/|" "$2" > "$TMP/sing-box/config.json"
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

run_migrate() {
  dir="$CASES/$1"
  conf="$TMP/$1"

  rm -rf "$conf"
  mkdir -p "$conf/.uci"
  cp "$dir"/hako* "$conf/"
  [ ! -d "$dir/subscriptions" ] || cp -R "$dir/subscriptions" "$conf/"
  hako "$conf" migrate.uc || return 1

  # the device settings, and the profiles a case expects something of
  for file in "$conf"/hako*; do
    expected="$dir/expected"
    [ "${file##*/}" = hako ] || expected="$dir/expected_${file##*/}"

    if [ "$update" = 1 ]; then
      [ "${file##*/}" = hako ] || [ -f "$expected" ] || continue
      cp "$file" "$expected"
    elif [ -f "$expected" ]; then
      cmp -s "$expected" "$file" || { show_diff "$expected" "$file" >&2; return 1; }
    elif [ "${file##*/}" = hako ]; then
      echo "  no expected" >&2
      return 1
    fi
  done

  # the migrated config still makes a valid sing-box config
  generate "$conf" "$TMP/$1.json" || return 1
  [ ! -f "$dir/expected.json" ] || check_json "$dir" "$TMP/$1.json"
}

if [ $# = 0 ]; then
  # The native editor also runs on the host with ucode and an isolated UCI directory.
  mkdir -p "$TMP/editor/.uci" || exit 1
  cp "$ROOT/hako/files/hako.conf" "$TMP/editor/hako" || exit 1
  HAKO_CONFDIR="$TMP/editor" HAKO_SAVEDIR="$TMP/editor/.uci" HAKO_TEMPLATE_DIR="$ROOT/hako/files/template" \
    "$UCODE" -L "$TMP/lib/*.uc" "$ROOT/tests/native-editor.uc" || exit 1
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

  case "$name" in
    migrate-*) test=run_migrate ;;
    *) test=run_generate ;;
  esac

  if "$test" "$name"; then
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
