# Hako

在 OpenWrt 上运行 sing-box 的简约客户端。

> 开发版本。当前由 [ucode 常驻管理器](docs/openwrt-backend.md) 直接注册 `luci.hako`，面向全新安装。参阅[产品规划](docs/product-plan.md)和[实现进度](IMPLEMENTATION.md)。

## 环境要求

- OpenWrt 25.12。后端依赖 `ucode-mod-uclient` 和 `ucode-mod-digest`，安装包已声明，离线安装时需一并准备。
- sing-box ≥ 1.15.0-beta.3。进入 LuCI「服务 → Hako」后，在「设置」中安装 GitHub 推荐版本，或上传官方 OpenWrt APK。推荐版本和 CI 使用 [common.sh](package/scripts/common.sh) 中的 `CORE_MIN_VERSION`，当前为 1.15.0-beta.3。

## 默认分流

新建配置使用 [geosite-cn](https://github.com/SagerNet/sing-geosite) 匹配国内域名，使用 [geoip-cn](https://github.com/SagerNet/sing-geoip) 匹配国内真实 IP。两个规则集都附带初始文件，sing-box 每 24 小时检查更新。更新软件包不会重写已有配置。

- 默认 A、AAAA 查询直接返回 FakeIP，连接时还原域名。无需为 IP 分流提前查询真实地址。
- HTTPS、SVCB 查询返回 `NOTIMP`，避免客户端使用记录中的地址提示。PTR、TXT、MX 等未命中规则的查询由 `dns.final` 指定的「系统 DNS」处理。
- 规则模式下，国内域名和国内真实 IP 走直连，未命中规则的连接也默认直连（`route.final` 为 `DIRECT`）。直连和代理节点地址按需使用「系统 DNS」解析。
- 新建配置只包含内置出站 `DIRECT` 和 `Global`，全局模式初始只有直连可选。要让未命中规则的连接走代理，请先添加节点或创建策略组，再到「路由规则 → 设置」中将 `final` 指向它。

「系统 DNS」（`local`）在 DNS 服务器主表中管理。删除前先将 `dns.final`、`route.default_domain_resolver` 和其他引用改到可用的服务器。表格显示 OpenWrt 公布的上游地址，自定义转发服务可能使用其他上游。「内置 DNS 服务器」仅保留「Fake IP」，可改标签和地址段，不能删除。恢复默认 DNS 规则会使用当前 FakeIP 的标签。

## 接管

默认只内置 TUN。启用 TUN 自动路由时，Hako 在运行配置中为网关和本机 DNS 加入内部监听 `dns-in`。局域网范围优先使用 OpenWrt 的 `lan` 接口，缺少该接口时从同名防火墙区域获取。可在 TUN 中进一步设置接口和 MAC 地址范围。

「自定义入站 → 添加入站」支持 Mixed 和 TProxy。新建的监听默认停用，启用后不改变 TUN 的状态。TProxy 只提供原生监听，需要用户自行配置防火墙、策略路由和相应内核模块。仅打开 TProxy 不会自动接管流量。

在本机 JSON 里新增的 Mixed、TProxy 也默认停用。仅修改标签时，能唯一识别的入站会保留原启停状态。需要同时改名和调整其他参数时，请使用入站表单。内置 TUN 可以停用，`dns-in` 保留给内部 DNS 监听。删除或改名前需先移除其他入站、API 监听和各配置规则中的引用。

## 端点配置

端点标签不能与入站、节点或策略组重名。入站为本机共用，新增和改名时会检查所有配置。订阅里的端点由所属策略组管理，启用后可按带前缀的标签用于入站匹配、路由、拨号和 MagicDNS。用原生 JSON 单独改名时会保留可唯一识别的端点 ID 和启停状态，并同步更新引用。若无法确认端点身份，请在「端点配置」中改名。

### WireGuard

在「端点配置」添加 WireGuard，填写本机的标签、地址和私钥，再到「对等方」添加公钥和允许的地址段。可以让本机 sing-box 生成密钥对，请在关闭弹窗前复制本机公钥交给对端。只接收连接的对等方可留空地址和端口。

保存后可以在路由规则、策略组或拨号字段中选用该端点。Hako 不会自动将手动端点加入 Global，也不会调整 TUN 绕过地址。若要通过 TUN 访问对端私网，请确认目标网段没有被 `route_exclude_address` 排除。停用端点会保留参数和密钥，运行配置中不再包含它。

### Tailscale 与 MagicDNS

1. 打开「端点配置 → 添加端点」，选择 Tailscale 并填写 `tag`。可在 `auth_key` 中填写认证密钥。需要浏览器登录时，先在「内核设置 → sing-box API」配置本机监听，例如 `127.0.0.1` 和一个空闲端口。保存端点后，在卡片菜单中选择「登录与状态」。这里也可以重新认证或退出登录。
2. 如需 MagicDNS，在「内核设置 → DNS」新建 Tailscale 服务器，选择已启用的端点。每个端点只能绑定一个 Tailscale DNS 服务器。`accept_default_resolvers` 和 `accept_search_domain` 默认关闭。
3. 在 FakeIP 规则前添加一条自定义 DNS 规则，将 `preferred_by` 和 `server` 都设为上一步的 **DNS 服务器标签**。路由规则使用 **端点标签**，例如将 `preferred_by` 和 `outbound` 都设为同一个 Tailscale 端点。Hako 不自动插入规则，也不改变原有的 `final`。
4. 若局域网设备通过 TUN 访问对端，请检查 `route_exclude_address`。默认排除的 `100.64.0.0/10`、`fd00::/8` 以及私网段可能覆盖目标地址，流量会先绕过 TUN。请按实际网络调整。

新建端点的 `state_directory` 默认使用 `/etc/hako/tailscale/<配置 ID>/<端点 ID>`。标签改名和停用不会删除状态。复制配置时，默认目录随新配置 ID 改变，自定义路径按原值保留。删除端点前若需要注销设备，请先退出登录。身份目录不会随配置自动删除，备份与导出文件请妥善保管。

## 策略组订阅

在「出站策略」中编辑策略组，打开「基本信息」下方的订阅开关即可填写订阅地址等参数。停用订阅会保留参数和缓存，停止更新并移除运行中的订阅成员。没有其他成员的组会暂时退出运行配置，仍可在策略页中编辑。重新启用时优先使用同一来源的缓存。

## 配置文件

在「配置文件」页按 **+** 从默认模板新建、导入本地 JSON 或添加远程配置。远程配置只读，可以复制为本地配置再编辑。「编辑配置」与各页表单共用原始 JSON。「运行配置」显示叠加本机设置和订阅之后的结果，两种视图都能导出。导出文件可能含节点凭据和 API 密钥，分享前请脱敏。

| 文件 | 用途 |
| --- | --- |
| `/etc/config/hako` | 插件设置、接管权限、配置索引、订阅关系、隐藏和启停状态 |
| `/etc/hako/sing-box.json` | 全部配置共用的入站、日志、Clash API、sing-box API 和缓存 |
| `/etc/hako/profiles/<id>.json` | sing-box 原生配置，包含各自的出口接口设置，保留导入文件中的本机同名字段 |
| `/etc/hako/subscriptions/<id>.<source>.json` | 各策略组或远程配置的活动缓存及待验证内容 |
| `/etc/hako/state.json` | 提交标记、配置版本、目标代次和文件摘要 |
| `/etc/hako/recovery.json` | 最近可用的运行配置及应用结果，用于故障恢复 |
| `/var/run/hako/run/<id>/config.json` | 单次检查和启动共用的候选文件，当前实例由 procd 标识 |

切换配置时本机设置优先。远程完整配置和策略组订阅用途不同，后者只提供节点。只应使用可信来源。原始配置不含运行时展开的订阅节点，依赖订阅的组可能不能单独运行。导出运行配置可获得展开后的快照，引用的本地规则集和证书仍需在目标机器上提供。

## 后台管理

procd 启动 [ucode 管理器](server/manager.uc)，由其独占 `luci.hako`。LuCI 继续提供登录和授权。关闭代理后仍可编辑配置、查看日志和安装内核。首次安装使用[默认配置](package/template/default.json)和[本机模板](package/template/sing-box.json)，代理默认关闭。

保存成功表示修改已写入设备。管理器合并连续修改，在后台完成预检、切换和就绪确认。页面标题旁显示应用进度。失败时保留已保存的编辑内容，尝试恢复上一次可运行的配置。可修改后再次保存，或点击「重试」。

sing-box 异常退出后，Hako 会在一分钟内最多自动恢复三次。再次退出达到上限时，Hako 撤销 DNS 重定向、防火墙和策略路由接管，保留启用设置并显示 `restart_limit`。排除故障后点击「重试」即可恢复接管。

```sh
ubus call luci.hako status
ubus call luci.hako apply_status
ubus call luci.hako config_read '{"scope":"settings"}'
```

恢复备份前先停止管理服务，将 `/etc/config/hako` 和整个 `/etc/hako/` 作为一组恢复后再启动。备份含节点、订阅凭据和端点身份，请妥善保管。

## 安装

Hako 只发布一个 `luci-app-hako` 软件包，包含管理服务、LuCI 入口和 Web 界面。[安装脚本](scripts/install.sh) 从 [GitHub Releases](https://github.com/cosxs/hako/releases/latest) 下载 `luci-app-hako.apk` 和 `luci-app-hako.apk.sha256`，校验通过后安装并启动服务。安装后访问 `http://路由器/hako/`，通过 LuCI 登录，在「设置」中单独安装 sing-box 内核。

**从双包版本切换**时，先备份原安装包、`/etc/config/hako` 和整个 `/etc/hako/`，用原版本的卸载脚本移除 `luci-app-hako` 和 `hako`，保留数据。已使用常驻管理器的配置可以继续使用。更早的旧存储格式需要移走旧配置后全新安装，管理器不会自动转换。

```shell
wget -O - https://github.com/cosxs/hako/raw/main/scripts/install.sh | sh
```

## 卸载

[卸载脚本](scripts/uninstall.sh) 停止服务并卸载 `luci-app-hako`，默认保留配置、订阅和端点身份。需要彻底删除 Hako 数据时，在仓库根目录执行 `sh scripts/uninstall.sh --purge`。两种方式都保留独立安装的 sing-box。

```shell
wget -O - https://github.com/cosxs/hako/raw/main/scripts/uninstall.sh | sh
```

## 编译

将整个仓库作为 feed 引入 OpenWrt SDK，保留 `server/`、`web/` 和 `package/` 的相对位置。先用 Node 24 和 pnpm 构建 Web 界面，产物写入 `web/dist/`。下面的命令在 SDK 根目录执行。

```shell
echo "src-git hako https://github.com/cosxs/hako.git;main" >> feeds.conf.default
./scripts/feeds update -a
(cd feeds/hako/web && pnpm install --frozen-lockfile && pnpm build && rm -rf node_modules)
./scripts/feeds install -p hako luci-app-hako
make package/feeds/hako/package/compile
```

用本地仓库时，feed 写成 `src-link hako /path/to/hako`，在该仓库的 `web/` 里构建即可。构建结束后删除 `node_modules` 可以避免 feed 扫描时遍历它。缺少前端产物时打包会失败。

SDK 按源码目录 `package/` 构建，`LUCI_NAME` 指定软件包名。修改后端或打包资源后可直接重新编译。修改前端后先重新执行 `pnpm build`，再编译软件包。

SDK 在 `bin/packages/<架构>/hako/` 下生成 `luci-app-hako-<版本>-r<修订号>.apk`。包内只有脚本、数据和静态资源，可跨架构使用。CI 将发布文件整理为 `dist/luci-app-hako.apk` 和 `dist/luci-app-hako.apk.sha256`。包内版本和管理器显示的版本都来自同一份 [Makefile](package/Makefile)。

## 源码结构

| 位置 | 职责 |
| --- | --- |
| [server/](server/) | ucode 常驻管理器、工作进程和业务模块 |
| [web/](web/README.md) | React 界面、表单与前端测试 |
| [package/](package/) | OpenWrt Makefile、LuCI 入口、菜单、权限、procd 服务、模板及规则集 |
| [scripts/](scripts/) | 安装和卸载脚本 |
| [tests/](tests/) | 配置生成、事务、应用、订阅和防火墙回归测试 |

后端由 [manager.uc](server/manager.uc) 接收请求并调度任务，[worker.uc](server/worker.uc) 执行后台操作。配置、存储、订阅、内核、网络和系统管理按功能划分。各模块职责见[后端目录](docs/openwrt-backend.md#3-目标目录与职责)。

### OpenWrt 安装路径

[package/Makefile](package/Makefile) 统一指定以下路径。仓库根目录的 `scripts/` 供用户在路由器上安装和卸载软件包，`package/scripts/` 中的脚本随包安装，供服务运行时调用。

| 仓库文件 | 设备路径 |
| --- | --- |
| [package/hako.init](package/hako.init) | `/etc/init.d/hako` |
| [package/hako.upgrade](package/hako.upgrade) | `/lib/upgrade/keep.d/hako` |
| [package/luci/entry.js](package/luci/entry.js) | `/www/luci-static/resources/view/hako/app.js` |
| [package/luci/menu.json](package/luci/menu.json) | `/usr/share/luci/menu.d/luci-app-hako.json` |
| [package/luci/acl.json](package/luci/acl.json) | `/usr/share/rpcd/acl.d/luci-app-hako.json` |
| [package/scripts/](package/scripts/) 和 [server/](server/) | `/usr/share/hako/` |
| [package/template/](package/template/) | `/usr/share/hako/template/` |
| [package/rule-set/](package/rule-set/) | `/usr/share/hako/rule-set/` |
| `web/dist/` | `/www/hako/` |

在仓库根目录运行 `make -C package stage-server DESTDIR="$(mktemp -d)"` 可检查服务和 LuCI 文件的安装布局。这个目标无需 OpenWrt SDK，跳过 Web 构建产物和包版本文件。

## 测试

| 命令 | 验证内容 |
| --- | --- |
| `cd web && pnpm test && pnpm lint && pnpm build` | 表单读写、扩展和未编辑字段保留、类型与生产构建 |
| `python3 tests/check-package.py` | 临时组装服务和 LuCI 文件，核对菜单、脚本权限及 RPC 授权 |
| `tests/run.sh` | 在临时 UCI 目录中执行原生编辑测试、渲染样例、比对 JSON 并运行 sing-box check。可用 `UCODE` 和 `SING_BOX` 指定程序 |
| `sh tests/router-manager.sh` | 在私有 ubusd 测试并发、故障恢复、订阅、跨配置引用和任务生命周期 |
| `sh tests/router-firewall.sh` | 用临时配置和 nft 检查 TUN、DNS、接口、MAC 与用户范围 |

**以下两项会修改运行配置，只在使用默认配置的专用 OpenWrt 虚拟机上分别执行。** `ucode tests/router-apply.uc --disposable` 验证合并、端口冲突、失败回退、重试与停机。使用独立的 192.168.72.0/24 测试 LAN、网关 192.168.72.1、已启用双栈 TUN 和 kmod-veth 时，运行 `sh tests/router-network.sh --disposable` 验证 DNS、网络事件、自愈和规则清理。

专用测试机还可运行 `ucode tests/router-control.uc --disposable`。该测试在默认配置运行时注入配置损坏，验证失败回退显示、停机和恢复。代理关闭且使用初始模板时，`ucode tests/router-save.uc --disposable` 交替写入日志保留天数和 NTP 间隔，分别记录保存与紧随其后的读取耗时。

`sh tests/router-crash.sh --disposable` 只用于刚启动默认 TUN 配置的一次性虚拟机。它会连续终止四次内核并重启管理器，核对接管清理、其他路由保留、失败状态和手动重试。不要在承载实际流量的设备上运行。

同一测试环境中，`ucode tests/router-load.uc --disposable` 临时关闭代理并在配置副本中测量 100、500、1,000 个节点的读取延迟。`sh tests/router-soak.sh --disposable` 默认运行 24 小时，反复检查提交、缓存、DNS、应用回退和管理器重启。两项测试都需要专用虚拟机，不要并发执行。

## License

[GPL-3.0](LICENSE)
