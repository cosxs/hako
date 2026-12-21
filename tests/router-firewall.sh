#!/bin/sh
# Run on the OpenWrt test guest. Use disposable UCI files and nft --check
# so none of the combinations can replace the active router configuration.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
src=$root/hako/files/ucode
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
mkdir -p "$tmp/.uci" "$tmp/lib"
ln -s "$src" "$tmp/lib/hako"
cp "$root/hako/files/hako.conf" "$tmp/hako"
cat > "$tmp/network" <<'EOF'
config interface 'lan'
  option device 'br-lan'
config interface 'vpn'
  option device 'vpn-extra'
EOF
cat > "$tmp/firewall" <<'EOF'
config zone
  option name 'lan'
  list network 'lan'
  list network 'vpn'
EOF
export HAKO_ROOT="$tmp/data" HAKO_TEMPLATE_DIR="$root/hako/files/template"
export HAKO_CONFDIR="$tmp" HAKO_SAVEDIR="$tmp/.uci" HAKO_PASSWD="$root/tests/passwd" HAKO_GROUP="$tmp/group"
echo 'test:x:751:' > "$tmp/group"
ucode -L "$tmp/lib/*.uc" "$src/native-migrate.uc"
config() { uci -c "$tmp" -P "$tmp/.uci" "$@"; }
tun() {
  ucode -e '
    const fs = require("fs"), path = getenv("HAKO_ROOT") + "/sing-box.json";
    const doc = json(fs.readfile(path)), o = doc.inbounds[0], key = ARGV[1];
    if (ARGV[0] == "read") print(join(" ", o[key] ?? []));
    else {
      if (ARGV[0] == "delete") delete o[key];
      else {
        o[key] ??= [];
        push(o[key], key == "exclude_uid" ? +ARGV[2] : ARGV[2]);
      }
      fs.writefile(path, sprintf("%J", doc));
    }
  ' "$@"
}
render() {
  config commit hako
  ucode -L "$tmp/lib/*.uc" "$src/generate.uc" > "$tmp/config.json"
  ucode -L "$tmp/lib/*.uc" "$src/firewall.uc" "$tmp/config.json" > "$tmp/rules"
  { echo 'add table inet hako'; echo 'delete table inet hako'; cat "$tmp/rules"; } | nft -c -f -
}
require_rule() { grep -Fq "$1" "$tmp/rules" || { echo "missing: $1"; exit 1; }; }
reject_rule() { if grep -Fq "$1" "$tmp/rules"; then echo "unexpected: $1"; exit 1; fi; }
excluded=$(tun read route_exclude_address)
test -z "$(config -q get hako.firewall || :)"
test "$(echo "$excluded" | wc -w)" -eq 11
test -z "$(tun read route_exclude_address_set || :)"
config add_list hako.router.bypass_group=test
config add_list hako.router.bypass_user=1234
if [ -d /sys/fs/cgroup/services/dnsmasq ]; then
  config add_list hako.router.bypass_service=dnsmasq
fi
for traffic in 0 1; do
  for dns in 0 1; do
    config set hako.router.proxy="$traffic"
    config set hako.router.dns="$dns"
    render
    require_rule 'iifname @lan'
    reject_rule 'vpn-extra'
    require_rule 'th dport 53 redirect to :1053'
    if [ "$dns" = 1 ]; then require_rule 'chain nat_output'; else reject_rule 'chain nat_output'; fi
    require_rule 'meta skuid { 453, 1234 }'
    require_rule 'meta skgid { 751 }'
    if [ -d /sys/fs/cgroup/services/dnsmasq ]; then require_rule 'socket cgroupv2 level 2 "services/dnsmasq"'; fi
    require_rule 'hook output priority mangle - 1'
    if [ "$dns" = 0 ]; then require_rule 'th dport 53 counter meta mark set 0x2024'; else reject_rule 'th dport 53 counter meta mark set 0x2024'; fi
    if [ "$traffic" = 0 ]; then
      require_rule 'ipv6-icmp } counter meta mark set 0x2024'
      if [ "$dns" = 1 ]; then require_rule 'th dport 53 return'; fi
    else
      reject_rule 'ipv6-icmp } counter meta mark set 0x2024'
    fi
    test "$(ucode -L "$tmp/lib/*.uc" "$src/inspect.uc" "$tmp/config.json" tun_exclude_uids | xargs)" = "453 1234"
    test "$(ucode -L "$tmp/lib/*.uc" "$src/inspect.uc" "$tmp/config.json" firewall_listeners)" = "tcp:1053 udp:1053"
    echo "ok tun proxy=$traffic dns=$dns"
  done
done

# Legacy firewall settings are backed up once, never imported into TUN.
config set hako.main.config_version=9
config set hako.firewall=hako
config set hako.firewall.mark=0x6f62
config add_list hako.firewall.bypass_address=192.0.2.0/24
config commit hako
cp "$tmp/hako" "$tmp/legacy"
cp "$HAKO_ROOT/sing-box.json" "$tmp/device-before.json"
ucode -L "$tmp/lib/*.uc" "$src/native-migrate.uc"
cmp "$tmp/legacy" "$HAKO_ROOT/backup-v9/hako"
cmp "$tmp/device-before.json" "$HAKO_ROOT/sing-box.json"
test -z "$(config -q get hako.firewall || :)"
echo 'ok retired TProxy settings'
config delete hako.router.bypass_user
config delete hako.router.bypass_group
config -q delete hako.router.bypass_service || :
render
reject_rule 'meta skuid'
reject_rule 'meta skgid'
reject_rule 'socket cgroupv2'
reject_rule 'chain output_ipv6'
tun add exclude_uid "321"
render
test "$(ucode -L "$tmp/lib/*.uc" "$src/inspect.uc" "$tmp/config.json" tun_exclude_uids)" = 321
echo "ok empty bypass lists and explicit TUN exclusion"

# Use synthetic netifd names so the guest's real network stays untouched.
cat > "$tmp/network" <<'EOF'
config interface 'testlan'
  option device 'br-test'
config interface 'testguest'
  option device 'br-guest'
config interface 'testvpn'
  option device 'test-wg'
config interface 'testuplink'
  option device 'test-wan'
EOF
cat > "$tmp/firewall" <<'EOF'
config zone
  option name 'lan'
  list network 'testlan'
  list network 'testguest'
config zone
  option name 'vpn'
  option input 'ACCEPT'
  list network 'testvpn'
config zone
  option name 'wan'
  list network 'testuplink'
EOF
config set hako.router.proxy=1
config set hako.router.dns=1
tun delete address
tun add address "172.19.0.1/30"
render
require_rule 'elements = { "br-test", "br-guest" }'
require_rule 'ip6 daddr != @tun_excluded6 reject'
require_rule 'ip6 daddr @tun_excluded6 return'
require_rule 'chain output_ipv6'
require_rule 'chain nat_output'

# Explicit selection can add a trusted VPN. Never add WAN, lo or unknown
# devices to the shared set used for LAN DNS and forwarded IPv6.
for device in br-test test-wg test-wan unknown0; do
  tun add include_interface "$device"
done
render
require_rule 'elements = { "br-test", "test-wg" }'
require_rule 'iifname @lan fib daddr type local'
require_rule 'chain forward_ipv6'
reject_rule 'chain nat_output'
reject_rule 'chain output_ipv6'
reject_rule 'chain router_output'
tun add include_interface "lo"
render
require_rule 'elements = { "br-test", "test-wg" }'
require_rule 'chain nat_output'
require_rule 'chain output_ipv6'

tun add exclude_interface "lo"
config commit hako
if ucode -L "$tmp/lib/*.uc" "$src/generate.uc" > /dev/null 2>"$tmp/conflict"; then
  echo 'accepted both TUN interface lists' >&2
  exit 1
fi
grep -Fq 'include_interface 和 exclude_interface 不能同时使用' "$tmp/conflict"
tun delete include_interface
tun add exclude_interface "br-guest"
render
require_rule 'elements = { "br-test" }'
reject_rule 'chain nat_output'
reject_rule 'chain output_ipv6'
tun add exclude_interface "br-test"
render
reject_rule 'chain dstnat'
reject_rule 'chain forward_ipv6'

echo 'ok TUN device selection, local switches and IPv6'

# Both LAN protections follow the same source MAC filter.
tun delete exclude_interface
tun add include_interface "br-test"
tun add include_interface "lo"
tun add include_mac_address "02:11:22:33:44:AA"
tun add include_mac_address "02-11-22-33-44-aa"
tun add include_mac_address "0211.2233.44bb"
render
require_rule 'elements = { "br-test" }'
require_rule 'elements = { 02:11:22:33:44:aa, 02:11:22:33:44:bb }'
check_mac() {
  for chain in dstnat forward_ipv6; do
    sed -n "/^  chain $chain {/,/^  }/p" "$tmp/rules" | grep -Fq "$1"
  done
  test "$(grep -c '@tun_macs' "$tmp/rules")" -eq 2
  require_rule 'chain nat_output'
  require_rule 'chain output_ipv6'
}
check_mac 'ether saddr != @tun_macs return'
tun add exclude_mac_address "0211223344cc"
config commit hako
if ucode -L "$tmp/lib/*.uc" "$src/generate.uc" > /dev/null 2>"$tmp/conflict"; then
  echo 'accepted both TUN MAC lists' >&2
  exit 1
fi
grep -Fq 'mutually exclusive' "$tmp/conflict"
tun delete include_mac_address
render
require_rule 'elements = { 02:11:22:33:44:cc }'
check_mac 'ether saddr @tun_macs return'
tun add exclude_mac_address "invalid"
config commit hako
if ucode -L "$tmp/lib/*.uc" "$src/generate.uc" > /dev/null 2>"$tmp/conflict"; then
  echo 'accepted an invalid source MAC' >&2
  exit 1
fi
grep -Fq 'invalid MAC address' "$tmp/conflict"
tun delete exclude_mac_address
render
reject_rule 'tun_macs'
echo "ok TUN MAC scope, validation and local output"
