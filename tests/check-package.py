"""Check the staged OpenWrt layout and ubus permissions without the SDK."""
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

repo = Path(__file__).resolve().parents[1]
package = repo / "package"
server = repo / "server"
with TemporaryDirectory() as stage:
    subprocess.run(["make", "-s", "stage-server", f"DESTDIR={stage}"], cwd=package, check=True)
    root = Path(stage)
    share = root / "usr/share"
    files = share / "hako"
    rpcd = share / "rpcd"
    acl = json.loads((rpcd / "acl.d/luci-app-hako.json").read_text())["luci-app-hako"]
    menus = json.loads((share / "luci/menu.d/luci-app-hako.json").read_text())
    home = "admin/services/hako"
    assert menus[home]["depends"]["acl"] == ["luci-app-hako"]
    assert menus[home]["action"] == {"type": "firstchild"}
    assert not (root / "www/hako").exists()
    routes = {key.removeprefix(home + "/"): row["action"] for key, row in menus.items() if key != home}
    assert all(key.startswith(home + "/") for key in menus if key != home)
    assert set(routes) == {
        "activity", "inbounds", "outbounds", "endpoints", "services", "dns",
        "rules", "core", "experimental", "profiles", "settings"
    }
    for key in routes:
        assert routes[key] == {"type": "view", "path": "hako/" + key}
    resources = root / "www/luci-static/resources"
    views = {action["path"] for action in routes.values() if action["type"] == "view"}
    assert views == {f"hako/{p.stem}" for p in (resources / "view/hako").glob("*.js")}
    for folder, installed in [("view", "view/hako"), ("lib", "hako")]:
        for source in (package / "luci" / folder).glob("*.js"):
            script = resources / installed / source.name
            assert script.read_bytes() == source.read_bytes(), source
            text = script.read_text()
            assert f"'require {'view' if folder == 'view' else 'baseclass'}';" in text, source
            for module in re.findall(r"'require hako\.([\w-]+)", text):
                assert (resources / "hako" / (module + ".js")).is_file(), (source, module)
    assert not (rpcd / "ucode/luci.hako").exists()
    init = root / "etc/init.d/hako"
    assert list(init.parent.iterdir()) == [init]
    for script in (init, files / "run.sh", files / "core-install.sh"):
        assert (script.stat().st_mode & 0o777) == 0o755, script
    assert (root / "lib/upgrade/keep.d/hako").read_bytes() == (package / "hako.upgrade").read_bytes()
    for path in ("common.sh", "manager.uc", "worker.uc", "template/default.json",
                 "rule-set/geoip-cn.srs", "rule-set/geosite-cn.srs"):
        assert (files / path).stat().st_size > 0, path
    assert {p.name for p in (files / "template").glob("*.json")} == {"default.json"}
    default = json.loads((files / "template/default.json").read_text())
    assert {"log", "inbounds", "outbounds", "dns", "route", "experimental"} <= default.keys()
    assert {"cache_file", "clash_api"} <= default["experimental"].keys()
    for source in server.rglob("*.uc"):
        assert (files / source.relative_to(server)).read_bytes() == source.read_bytes(), source
    api = (files / "rpc.uc").read_text()
public = set(re.findall(r"^    ([a-z_]+): ", api, re.M))
read, write = (set(acl[side]["ubus"]["luci.hako"]) for side in ("read", "write"))
assert not read & write
assert public == read | write, public ^ (read | write)
assert {"config_read", "config_save", "profile_export", "core_install", "service_control",
        "config_runtime", "task_status", "tailscale_auth", "wireguard_keypair"} <= write
assert {"apply_status", "status", "overview", "traffic"} <= read
assert "uci" not in acl["write"]["ubus"]
assert "file" not in acl["write"]
assert not {"core_latest", "core_takeover"} & public
assert all("/usr/bin/sing-box" not in path.read_text() for path in server.rglob("*.uc"))
assert 'CORE="/usr/libexec/hako/sing-box"' in (package / "scripts/common.sh").read_text()
print(f"luci.hako: {len(public)} methods with explicit permissions")
