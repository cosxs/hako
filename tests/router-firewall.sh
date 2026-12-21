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
cp "$root/hako/files/template/hako_template" "$tmp/hako_default"
export HAKO_CONFDIR="$tmp" HAKO_SAVEDIR="$tmp/.uci" HAKO_PASSWD="$root/tests/passwd" HAKO_GROUP="$tmp/group"
echo 'test:x:751:' > "$tmp/group"
config() { uci -c "$tmp" -P "$tmp/.uci" "$@"; }
render() {
  config commit hako
  ucode -L "$tmp/lib/*.uc" "$src/generate.uc" > "$tmp/config.json"
  ucode -L "$tmp/lib/*.uc" "$src/firewall.uc" "$tmp/config.json" > "$tmp/rules"
  { echo 'add table inet hako'; echo 'delete table inet hako'; cat "$tmp/rules"; } | nft -c -f -
}
require_rule() { grep -Fq "$1" "$tmp/rules" || { echo "missing: $1"; exit 1; }; }
reject_rule() { if grep -Fq "$1" "$tmp/rules"; then echo "unexpected: $1"; exit 1; fi; }
config add_list hako.router.bypass_group=test
config add_list hako.router.bypass_user=1234
if [ -d /sys/fs/cgroup/services/dnsmasq ]; then
  config add_list hako.router.bypass_service=dnsmasq
fi
for mode in tun tproxy; do
  if [ "$mode" = tproxy ]; then
    config set hako.tun.enabled=0
    config set hako.tproxy.enabled=1
  fi
  for traffic in 0 1; do
    for dns in 0 1; do
      config set hako.router.proxy="$traffic"
      config set hako.router.dns="$dns"
      render
      require_rule 'iifname @lan'
      require_rule 'th dport 53 redirect to :1053'
      if [ "$dns" = 1 ]; then require_rule 'chain nat_output'; else reject_rule 'chain nat_output'; fi
      if [ "$mode" = tun ] || [ "$traffic" = 1 ] || [ "$dns" = 1 ]; then
        require_rule 'meta skuid { 453, 1234 }'
        require_rule 'meta skgid { 751 }'
        if [ -d /sys/fs/cgroup/services/dnsmasq ]; then require_rule 'socket cgroupv2 level 2 "services/dnsmasq"'; fi
      fi
      if [ "$mode" = tproxy ]; then
        require_rule 'chain prerouting'
        if [ "$traffic" = 1 ]; then require_rule 'chain output {'; else reject_rule 'chain output {'; fi
      else
        require_rule 'hook output priority mangle - 1'
        if [ "$dns" = 0 ]; then require_rule 'th dport 53 counter meta mark set 0x2024'; else reject_rule 'th dport 53 counter meta mark set 0x2024'; fi
        if [ "$traffic" = 0 ]; then
          require_rule 'ipv6-icmp } counter meta mark set 0x2024'
          if [ "$dns" = 1 ]; then require_rule 'th dport 53 return'; fi
        else
          reject_rule 'ipv6-icmp } counter meta mark set 0x2024'
        fi
        test "$(ucode -L "$tmp/lib/*.uc" "$src/inspect.uc" "$tmp/config.json" tun_exclude_uids | xargs)" = "453 1234"
      fi
      echo "ok $mode proxy=$traffic dns=$dns"
    done
  done
done
config delete hako.router.bypass_user
config delete hako.router.bypass_group
config -q delete hako.router.bypass_service || :
config set hako.firewall.ipv6=0
render
reject_rule 'meta skuid'
reject_rule 'meta skgid'
reject_rule 'socket cgroupv2'
require_rule 'chain output_ipv6'
config set hako.tun.enabled=1
config set hako.tproxy.enabled=0
config add_list hako.tun.exclude_uid=321
render
test "$(ucode -L "$tmp/lib/*.uc" "$src/inspect.uc" "$tmp/config.json" tun_exclude_uids)" = 321
echo "ok empty bypass lists and explicit TUN exclusion"
