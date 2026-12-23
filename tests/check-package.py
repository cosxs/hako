"""Check the single ubus API surface without requiring an OpenWrt host."""
import json
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
files = root / "hako/files"
rpcd = root / "luci-app-hako/root/usr/share/rpcd"
acl = json.loads((rpcd / "acl.d/luci-app-hako.json").read_text())["luci-app-hako"]
api = (files / "ucode/manager/rpc.uc").read_text()
public = set(re.findall(r"^    ([a-z_]+): ", api, re.M))
read, write = (set(acl[side]["ubus"]["luci.hako"]) for side in ("read", "write"))
assert not read & write
assert public == read | write, public ^ (read | write)
assert {"config_read", "config_save", "profile_export", "core_install", "service_control",
        "config_runtime", "task_status", "tailscale_auth", "wireguard_keypair"} <= write
assert {"apply_status", "status", "overview"} <= read
assert "uci" not in acl["write"]["ubus"]
assert not (rpcd / "ucode/luci.hako").exists()
assert list(files.glob("*.init")) == [files / "hako.init"]
assert (files / "ucode/manager.uc").is_file()
assert (files / "ucode/worker.uc").is_file()
print(f"luci.hako: {len(public)} methods with explicit permissions")
