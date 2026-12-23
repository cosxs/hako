# Hako

在 OpenWrt 上运行 sing-box 的简约客户端。

> 开发中，尚未可用。规划见 [docs/product-plan.md](docs/product-plan.md)。

## 环境要求

- OpenWrt 25.12
- sing-box ≥ 1.15.0-beta.3。进入 LuCI「服务 → Hako」后，在「设置」中安装 GitHub 推荐版本，或上传官方 OpenWrt APK。推荐版本和 CI 使用 [common.sh](hako/files/common.sh) 中的 `CORE_MIN_VERSION`，当前为 1.15.0-beta.3。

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
| `/etc/hako/subscriptions/<id>/<group-id>.json` | 各策略组的订阅缓存 |
| `/var/run/hako/config.json` | 合并并通过检查的运行副本，重载时重建 |

切换配置时本机设置优先。远程完整配置和策略组订阅用途不同，后者只提供节点。只应使用可信来源。原始配置不含运行时展开的订阅节点，依赖订阅的组可能不能单独运行。导出运行配置可获得展开后的快照，引用的本地规则集和证书仍需在目标机器上提供。

升级到存储版本 9 时，Hako 先在 `/etc/hako/backup-v8/` 备份旧 UCI，再迁移各份配置。以升级时当前配置的日志和 API 设置为本机设置。首次安装使用 [默认配置](hako/files/template/default.json) 和 [本机模板](hako/files/template/sing-box.json)。

存储版本 10 移除 TProxy 自动接管和旧防火墙设置。版本 9 的 UCI 和本机 JSON 备份在 `/etc/hako/backup-v9/`。已启用或改过参数的旧 TProxy、Mixed 保留为自定义入站。**之前使用 TProxy 自动接管的设备，升级前请先切换到 TUN，或准备好自己的转发规则。**

存储版本 11 将 `route.auto_detect_interface` 移到各份配置。升级时只为缺少此字段的本地配置补上原本机设置，保留显式值和远程原文。版本 10 的 UCI 和受影响的 JSON 备份在 `/etc/hako/backup-v10/`。新建配置默认开启自动检测，导入配置沿用原文。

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

## 源码结构

| 位置 | 职责 |
| --- | --- |
| [web](web/README.md) | React 页面、共享组件和表单编辑操作 |
| [luci-app-hako](luci-app-hako/) | LuCI 登录入口、权限、rpcd 接口与前端打包 |
| [hako/files](hako/files/) | OpenWrt 服务、内核安装、订阅、配置与防火墙 |
| [tests](tests/) | 旧配置迁移、原生 JSON 编辑、策略和防火墙回归测试 |

在 `hako/files/ucode/` 中，`native.uc` 关联 JSON 配置项与 UCI 扩展信息，`editor.uc` 提供原生快照、批量编辑和标签引用更新。`manage.uc` 调用 `generate.uc` 生成运行副本，检查通过后写入，应用失败时回滚。`legacy.uc` 只供旧版 UCI 导入使用。

## 测试

在 `web/` 中执行 `pnpm test`，检查表单产生的原生 JSON 操作、节点协议、嵌套规则、扩展信息和未编辑字段保留。使用 Node.js 24 或更高版本，无需连接路由器。

`tests/run.sh` 不带参数时先在临时 UCI 目录里验证原生编辑事务、冲突检测和引用更新，再用 `tests/cases` 下的旧 UCI 样例在临时目录迁移到原生 JSON，运行 `generate.uc`，与各用例的预期结果比对，并用 `sing-box check` 检查生成的配置。在装有 Hako 依赖的设备上，或装有 ucode（含 uci 模块）和 sing-box 的 Linux 上，于仓库根目录运行 `tests/run.sh` 即可；命令路径可用 `UCODE`、`SING_BOX` 环境变量指定。修改生成逻辑后，用 `tests/run.sh --update` 重新生成预期结果，再核对差异。

在 OpenWrt 测试机执行 `sh tests/router-endpoints.sh` 验证端点改名与复制、订阅引用、目录冲突和认证超时。执行 `sh tests/router-native.sh` 验证原生编辑、更新与失败保护，执行 `sh tests/router-policy.sh` 检查订阅重名、更新版本、成员筛选和定时间隔。`sh tests/router-firewall.sh`，可单独检查 TUN 的本机流量、DNS 开关、接口和 MAC 范围及绕过名单。测试使用临时配置和 `nft --check`，保留正在运行的规则。

## License

[GPL-3.0](LICENSE)
