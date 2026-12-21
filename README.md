# Hako

在 OpenWrt 上运行 sing-box 的简约客户端。

> 开发中，尚未可用。规划见 [docs/product-plan.md](docs/product-plan.md)。

## 环境要求

- OpenWrt 25.12
- sing-box ≥ 1.15.0-beta.3。进入 LuCI「服务 → Hako」后，在「设置」中安装 GitHub 推荐版本，或上传官方 OpenWrt APK。推荐版本和 CI 使用 [common.sh](hako/files/common.sh) 中的 `CORE_MIN_VERSION`，当前为 1.15.0-beta.3。

## 默认分流

新建配置使用 [geosite-cn](https://github.com/SagerNet/sing-geosite) 匹配国内域名，使用 [geoip-cn](https://github.com/SagerNet/sing-geoip) 匹配国内真实 IP。两个规则集都附带初始文件，sing-box 每 24 小时检查更新。更新软件包不会重写已有配置。

- 局域网名称、系统 hosts 和本地反查交给 `local`。公网 A、AAAA 查询直接返回 FakeIP，连接时还原域名。无需为 IP 分流提前查询真实地址。
- 公网 HTTPS、SVCB 查询返回 `NOTIMP`，避免客户端使用记录中的地址提示。TXT、MX 等未命中规则的查询由第一台 DNS 服务器 `local` 处理。
- 规则模式下，匹配国内域名或国内真实 IP 的连接走 `Direct`，其余交给 `Final`。直连和代理节点地址按需使用 `local` 解析。新配置的 `Proxy` 组初始仅含 `Direct`，使用代理前需添加并选用节点。

## 安装

```shell
wget -O - https://github.com/cosxs/hako/raw/main/install.sh | sh
```

## 卸载

会同时删除配置、配置文件和日志。

```shell
wget -O - https://github.com/cosxs/hako/raw/main/uninstall.sh | sh
```

## 编译

luci-app-hako 带有全屏界面（`http://路由器/hako/`），源码在 `web/`，用 Node 24 和 pnpm 构建，产物输出到 `luci-app-hako/root/www/hako/`，不进 git。OpenWrt SDK 里没有 Node，所以在 SDK 里打包前，要先在 feed 的源码目录里构建前端：

```shell
echo "src-git hako https://github.com/cosxs/hako.git;main" >> feeds.conf.default
./scripts/feeds update -a
(cd feeds/hako/web && pnpm install --frozen-lockfile && pnpm build && rm -rf node_modules)
./scripts/feeds install -a
make package/luci-app-hako/compile
```

用本地的仓库时，feed 写成 `src-link hako /path/to/hako`，在该仓库的 `web/` 里构建即可。`node_modules` 构建完就删掉，免得 feed 扫描时遍历它。React 是唯一的业务界面，LuCI 提供菜单入口和登录会话。缺少前端产物时打包会失败。CI 会先构建前端再打包。

## 测试

`tests/run.sh` 用 `tests/cases` 下的 UCI 配置运行 `generate.uc` 和 `migrate.uc`，与各用例的预期结果比对，并用 `sing-box check` 检查生成的配置。在装有 Hako 依赖的设备上，或装有 ucode（含 uci 模块）和 sing-box 的 Linux 上，于仓库根目录运行 `tests/run.sh` 即可；命令路径可用 `UCODE`、`SING_BOX` 环境变量指定。修改生成逻辑后，用 `tests/run.sh --update` 重新生成预期结果，再核对差异。

在 OpenWrt 测试机执行 `sh tests/router-firewall.sh`，可单独检查 TUN 和 TProxy 的本机流量、DNS 开关和绕过名单。测试使用临时配置和 `nft --check`，保留正在运行的规则。

## License

[GPL-3.0](LICENSE)
