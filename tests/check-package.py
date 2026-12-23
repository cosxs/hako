"""Check the package layout and ubus permissions without an OpenWrt host."""
import json
from pathlib import Path
import re

repo = Path(__file__).resolve().parents[1]
root = repo / "package/root"
server = repo / "server"
files = root / "usr/share/hako"
rpcd = root / "usr/share/rpcd"
acl = json.loads((rpcd / "acl.d/luci-app-hako.json").read_text())["luci-app-hako"]
api = (server / "rpc.uc").read_text()
public = set(re.findall(r"^    ([a-z_]+): ", api, re.M))
read, write = (set(acl[side]["ubus"]["luci.hako"]) for side in ("read", "write"))
assert not read & write
assert public == read | write, public ^ (read | write)
assert {"config_read", "config_save", "profile_export", "core_install", "service_control",
        "config_runtime", "task_status", "tailscale_auth", "wireguard_keypair"} <= write
assert {"apply_status", "status", "overview"} <= read
assert "uci" not in acl["write"]["ubus"]
assert not (rpcd / "ucode/luci.hako").exists()
init = root / "etc/init.d/hako"
assert list(init.parent.iterdir()) == [init]
for script in (init, files / "run.sh", files / "core-install.sh"):
    assert script.stat().st_mode & 0o111, script
assert (root / "lib/upgrade/keep.d/hako").is_file()
assert (server / "manager.uc").is_file()
assert (server / "worker.uc").is_file()
print(f"luci.hako: {len(public)} methods with explicit permissions")
