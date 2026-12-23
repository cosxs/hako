# Hako 产品规划

> 在 OpenWrt 上运行 sing-box 的简约客户端。

本文记录 M0、M1 的功能范围。当前后端由 [procd 托管的 ucode 常驻管理器](openwrt-backend.md) 提供，安装和测试步骤见 [README](../README.md)。

## 1. 理念

- **原生配置**。表单与 JSON 编辑器共享 sing-box 原生文档，UCI 管理 Hako 自身设置与扩展。
- **运行配置**。本机接管和管理参数优先。订阅节点在运行副本中展开，原始文件可独立查看与导出。
- **少即是多**：只暴露必要的开关，其余都是合理的默认值，不让用户面对上百个选项。
- **现代**：OpenWrt 25.12，使用 fw4/nftables、ucode 和 React，不依赖 Lua、Ruby 或 Python。
- **干净**：启动失败就不接管流量；停止后系统回到安装前的状态。

## 2. 范围

只做 **M0** 和 **M1**，之后的方向等 M1 完成后再定。

### M0 · 脚手架

- 一个 feed 仓库，包含两个包：`hako`（后端）和 `luci-app-hako`（界面）。翻译由 po 文件自动生成 `luci-i18n-hako-zh-cn`。
- 所有包都与架构无关（`PKGARCH:=all`），每个 OpenWrt 版本只需构建一次。
- GitHub Actions：用 OpenWrt 25.12 SDK 构建，产出 apk。打 `v*` tag 时自动发布到 GitHub Release。
- `install.sh` 从 GitHub Release 下载安装；`uninstall.sh` 负责卸载。暂不自建签名软件源（`feed.sh`）。

**完成标准**：CI 产出的包能装到 OpenWrt 25.12 上，LuCI 菜单里出现“Hako”。

### M1 · 生成器与透明代理

| 能力 | 内容 |
| --- | --- |
| 运行 | procd 托管 sing-box，崩溃后自动拉起；启动前执行 `sing-box check`，不通过就不启动；重载失败时保留旧配置继续运行 |
| 内核 | 从 GitHub 安装推荐版本，或上传官方 APK。要求 sing-box ≥ 1.15.0-beta.3 |
| 生成器 | 读取原生配置，合并本机设置和订阅，在运行目录生成可检查的 JSON |
| 端点 | 按配置文件管理 WireGuard 和 Tailscale。WireGuard 支持多对等方、密钥生成和 UDP NAT。Tailscale 支持独立状态目录、登录管理和 MagicDNS。两者共用拨号字段，可在入站匹配、出站选择、路由 `preferred_by` 和策略组成员中引用 |
| 节点 | 手动添加、编辑、删除。支持 Shadowsocks、VMess、VLESS（含 Reality）、Trojan、Hysteria2（可端口跳跃）、TUIC、AnyTLS、NaiveProxy、Snell（v4/v5、v6）、SSH、SOCKS、HTTP；全部 12 种协议共用节点编辑器和拨号字段表单；Hysteria v1、ShadowTLS（只是给其他节点包一层 TLS 的前置，不单独使用；订阅里的 ShadowTLS 节点照常保留，订阅策略不会把它加入）、Tor（需另装 tor）、bridge（三层转发）不做；订阅里的 WireGuard 等 endpoint 节点照常使用 |
| 策略组 | 手动选择或自动测速。支持手动排序、展开其他组、包含本地代理、引入订阅、正则筛选和隐藏策略组。 |
| 出站模式 | 规则判定 / 全局代理 / 直接连接，运行时切换；全局模式下已接管的连接按 Global 规则分流，保留用户的绕过设置 |
| 透明代理 | 只内置 TUN，默认开启 auto_route 和 auto_redirect。自定义 TProxy 由用户管理转发规则。 |
| 访问控制 | 按设备（IP 或 MAC）设置黑名单或白名单 |
| 绕过与分流 | TUN 使用原生排除网段。TProxy 由用户在路由规则中指定哪些网段直连。公网地址查询先返回 FakeIP，连接时按域名匹配 `geosite-cn`，已知的真实地址按 `geoip-cn` 匹配。规则模式下两者命中均直连，未命中规则的流量也默认直连。 |
| 订阅 | 每个策略组可填写一个订阅地址，支持手动和定时更新，以及通过其他策略组复用节点。 |
| 配置文件 | 创建、导入、本地与远程配置、复制、编辑、导出、查看运行配置和切换。使用中不可删除。 |
| 日志 | 日志设置在页面上方：自动清理（默认开启）、保留天数（默认 7 天）、内核日志级别；下方插件日志和内核日志分两个标签，只显示当天的日志并自动刷新，「清空」只清空显示、不删除文件；后台按天保存，每天零点轮转 |

**M1 不做**（之后再定）：分享链接导入、订阅的格式转换（Clash、分享链接、base64）、redirect 接管模式、自定义 JSON 片段（DNS 规则除外）。

**完成标准**：在 x86_64 虚拟机和一台 arm64 真机上，只用表单添加一个节点就能跑通透明代理；访问控制生效；停止服务后路由、nft 规则和 DNS 都恢复原状。

## 3. 设计

### 3.1 配置

当前采用两份原生 JSON 和一份插件设置。文件目录与导入导出说明见 [README](../README.md#配置文件)。

| 来源 | 管理范围 |
| --- | --- |
| 本机 sing-box.json | 日志、全部入站、API 服务、Clash API 和缓存 |
| profiles 下的原始 JSON | DNS、NTP、HTTP 客户端、节点与组、路由、规则集、端点及其他原生配置 |
| UCI hako | 自身设置、设备权限、配置名称与 URL、自动更新、附加成员、隐藏及停用状态 |

本地文件可以直接编辑。远程完整配置按间隔更新，原文只读，可复制为本地配置。新建使用默认模板。导入时不自动插入模板路由规则。原始配置仍保留被本机覆盖的字段。界面的表单行仅用于编辑，不再为每份配置写 UCI 包。

#### 3.1.1 策略组的成员和订阅

每个 `selector` 或 `urltest` 都能配置一个 `policy_path`。订阅卡片位于基本信息下方，新建组默认关闭订阅。开启 `subscription.enabled` 后同时展示 `policy_path`、`update_interval`、`external_policy_name_prefix` 和 `user_agent`。关闭后保留参数、缓存与上次更新时间，停止手动和自动更新，生成运行配置时跳过该组的订阅节点。仅靠该订阅提供成员的组在停用期间不写入运行配置，有其他可用成员的组继续使用这些成员。重新开启时，地址和 User-Agent 没变且缓存存在就复用缓存。

策略组的扩展信息按 `hidden`、`members` 和 `subscription` 组织。`members` 包含 `include_other_group`、`include_all_proxies` 和 `policy_regex_filter`。UCI 沿用原有选项名称，用 `subscription_enabled` 存储订阅开关，独立于组自身的 `enabled`。没有开关的旧配置按是否填写 `policy_path` 判断初始状态。

多个组复用同一个订阅时，在一个组里配置地址，其他组通过 `include_other_group` 引入它的成员。提供订阅的组可以设为隐藏，在「显示隐藏组」中管理。路由规则和拨号字段直接引用策略组。

成员按下列顺序合并，重名时保留第一次出现的位置。

1. `outbounds` 中手动排列的出站。引用其他策略组会保留该组的选择或测速行为。
2. `include_other_group` 引入其他组已经解析的成员，支持递归。组内显式列出的子组保留为一个成员。
3. `include_all_proxies` 启用后引入本地代理节点，排除直连、策略组、ShadowTLS 和订阅节点。
4. 订阅启用时，`policy_path` 下载的 sing-box JSON 中可用的节点。

`policy_regex_filter` 只筛选第 2 到 4 项，忽略大小写。默认成员候选和运行配置由同一个 ucode 函数展开。来自订阅的节点按原名匹配，按带前缀的名称保存。复制订阅组需选择未占用的前缀，停用的本地节点仍保留其标签。仅内置的 `global` 组自动收集本地代理、直连和可见组，普通组的 `hidden` 控制日常显示。

订阅只提取 `outbounds` 和 `endpoints` 中的节点，跳过 direct、block、dns、selector 和 urltest。ShadowTLS 可被其他节点引用，不单独加入成员。填写 `external_policy_name_prefix` 后节点名为「前缀 · 原名」，否则保留原名。同一订阅内的 `detour` 随此前缀更新，无法解析的 `domain_resolver` 回落到当前配置的默认解析器。不同来源的节点标签冲突会阻止保存，需调整前缀。

> **技术验证结论**（OpenWrt 25.12 容器，sing-box 1.14.3）：`tun` 入站的 `auto_route` + `auto_redirect` 能接管局域网设备和路由器自身的流量。TCP 经 nftables 重定向，UDP 经策略路由进入 TUN；sing-box 自建 `inet sing-box` 表，与 fw4 互不影响，重启防火墙不丢接管，停止后清理干净。节点不可用时流量不会泄露为直连。TProxy 由 Hako 自建 `inet hako` 表和策略路由，同样逐项验证通过。

### 3.2 数据模型

`native.uc` 将原生配置项和扩展信息关联起来。界面读取带版本的快照，使用 `kind` 和 `id` 定位条目。`value` 保留原生对象和标签，`extra` 记录启停、隐藏、动态成员和订阅。逻辑规则直接包含原生子规则数组。

`editor.uc` 对一批修改检查版本和引用。修改单个字段时，未编辑的键、数值、数组及嵌套对象保留原样。配置文件和本机配置分别存储，修改标签时同步处理受影响的跨文件引用。配置索引与扩展信息仍写入 UCI。直接在 JSON 编辑器中改写规则内容可能改变其元数据关联。

### 3.3 运行时合并

1. 读取用户的原始配置，按 UCI 中的停用状态过滤条目，保持其余数组顺序。
2. 展开 3.1.1 的策略组成员和订阅节点。订阅中的路由、DNS 与入站不会引入本机。
3. 本机日志与入站整体覆盖。API 服务按类型替换，其他服务保留。只覆盖 experimental 下的 clash_api 和 cache_file。路由设置全部取自当前配置。
4. TUN 自动路由时将本机绕过用户解析为 UID 并与显式排除项去重。保留原始文件中的 route.default_mark。
5. 在私有目录检查合并结果，已安装内核时执行 sing-box check，接管规则用 nft -c 检查。通过后切换运行实例。切换异常时恢复上一份可用实例，保留最新编辑内容。

### 3.3.1 日志

- 插件日志 `/var/log/hako/app.log`、内核日志 `/var/log/hako/core.log` 记录当天的内容；sing-box 的标准输出由 Hako 写入 `core.log`，不使用 `log.output`。
- 管理器在日期变化时把前一天的内容追加到 `app-YYYY-MM-DD.log`、`core-YYYY-MM-DD.log` 并清空当前文件；服务启动时也会补做一次。采用“复制后清空”，sing-box 无需重启。
- `logs.auto_clean` 开启时，删除超过 `logs.retention_days` 天的旧日志。
- 日志在内存中，路由器重启后清空。
- 界面只显示当天的日志；之前日期的文件只在后台保留，供命令行查看。界面上的「清空」只清空显示：之后只显示点击后新写入的内容，日志文件不受影响。

### 3.3.2 接管与 DNS

打开接管后：

1. **连接**：
   - **TUN**：`auto_route` + `auto_redirect` 接管局域网设备和路由器自身的流量，规则由 sing-box 设置。默认仅配置 `route_exclude_address` 中的 11 个地址段，`route_exclude_address_set` 留空。默认配置通过路由规则将 `geosite-cn` 和 `geoip-cn` 匹配的连接送往 `DIRECT`。
   - **TProxy 监听字段**与 sing-box API 复用同一组件。接管页单独展示「监听字段」，`detour` 填写入站标签。`routing_mark` 支持十进制整数及十六进制字符串。`udp_timeout` 在「监听字段」中按秒编辑，默认 300 秒。
   - **自定义 TProxy** 的 `network` 可选择全部、TCP 或 UDP。新建入站默认停用。Hako 不安装 TProxy 转发规则、策略路由或指定出口标记。启用 TProxy 不会关闭 TUN。
   - TUN 开启自动路由时，Hako 在运行配置中提供内部 DNS 入站 `dns-in`（默认端口 1053），用 `inet hako` 补充网关和本机回环 DNS 的接管、路由器自身流量控制及 IPv6 保护。
   - **随 sing-box 存亡**：procd 运行的是 `run.sh`，它在 sing-box 启动后设置规则，sing-box 一退出（崩溃或停止）立即删除，procd 重启 sing-box 时再设置。sing-box 反复崩溃、procd 放弃重启时，规则已经删除，流量直连，不会断网。
   - **TUN 也一样**：sing-box 正常退出时会自己撤掉 TUN 的规则，但崩溃或被杀时会留下 `inet sing-box` 表和策略路由，让路由器断网。`run.sh` 在 sing-box 启动前和退出后清理这些残留：路由表、优先级和标记取自运行配置的 TUN 入站（没写的用 sing-box 的默认值），逐条删除能对上的规则（规则优先级起的 4 个优先级里带这些标记、查这张表、`goto` 或 `nop` 的；回退优先级里查这张表的；优先级 1 上 `auto_redirect` 为重定向路由加的、查一张随机编号路由表的那条），不按优先级整个清空，别人的规则不受影响。
   - **IPv6 接管**由 TUN 的 IPv6 地址决定，独立于 DNS 解析策略。只有 IPv4 地址时，Hako 对接管范围内的 IPv6 流量执行防泄露，并保留 TUN 排除网段。
   - **接口范围**优先沿用 netifd 的 lan 接口，没有该接口时读取 lan 防火墙区域。TUN 的 `include_interface` 和 `exclude_interface` 互斥，显式包含时可添加其他受信任设备，排除 WAN 及默认路由出口。DNS 和 IPv6 保护随接口、MAC 及网络热插拔联动。
   - TUN 的 `route_exclude_address` 由入站配置管理。可按需添加 `ip_cidr` 或 `ip_is_private` 路由规则。
   - **全局代理模式**下，默认的 `clash_mode Global` 规则优先于国内域名和 IP 直连规则。用户手动设置的 TUN 绕过地址和规则集在所有模式下生效。切换模式时，Hako 写入 `main.mode` 并通过 Clash API 应用选择，保留 `clash_api.default_mode`。只切换模式不会改变 TUN 配置。启动后 `run.sh` 会重新应用已选模式。
2. **DNS 与连接分流**。默认模板的 DNS 服务器和路由规则相互独立，软件升级保留已有配置。
   - HTTPS 和 SVCB 类型的 DNS 查询返回 `NOTIMP`，避免使用服务记录中的真实地址提示。普通 A 和 AAAA 查询直接返回 FakeIP，TTL 为 30 秒。PTR、TXT、MX 等其余查询使用 `dns.final` 指定的「系统 DNS」，不依赖服务器排列顺序。
   - 连接到 FakeIP 时，sing-box 还原域名。保留嗅探、DNS 劫持和模式切换规则。需要拒绝 QUIC 时，用户可添加匹配 `protocol: quic` 的 `reject` 规则。随后按 `geosite-cn` 匹配域名，按 `geoip-cn` 匹配已有的真实 IP。两者命中均直连。未命中规则时使用 `route.final`，模板默认指向内置直连出站 `DIRECT`。
   - 无默认 DNS 预查询或路由解析动作。直连请求和代理节点地址需要解析时由 `route.default_domain_resolver` 指定的「系统 DNS」处理。代理能接收域名时，目标域名可交给代理端解析。默认模板只保留 `DIRECT` 和 `Global`，不预建普通策略组。`Global` 初始只包含 `DIRECT`，运行时自动加入可用节点和未隐藏的策略组。
   - 「系统 DNS」属于普通服务器，可编辑，解除引用后可以删除。「内置 DNS 服务器」只保留「Fake IP」，可修改标签和地址段，不能删除。恢复默认 DNS 规则时按类型查找当前已启用的 FakeIP 服务器。需要真实 IP 的例外可在 FakeIP 规则前添加。旧配置仍支持 `evaluate`、`match_response` 和 `respond`。
3. **路由器自身**。在「设置」页分别控制普通流量和 TCP/UDP 53 端口查询，默认均开启。两项都只作用于本机发起的连接，局域网接管不变。DoH、DoT、DoQ 按普通流量处理。仅启用本机 DNS 接管时，请注意未被接管的本机连接无法直接使用 FakeIP。
   - 用户、用户组、服务三份名单取并集。用户和组按套接字的 UID、GID 匹配，服务按 `services/<服务名>` 的 cgroup v2 匹配。配置了服务时才监听 procd 通知，在服务启动或停止后刷新规则。
   - TUN 使用 `auto_route` 和 `auto_redirect`。Hako 在 sing-box 的 output 链之前给应绕过的本机包设置 TUN 输出标记，绕过用户同时并入 `exclude_uid`，并在回退路由前为这些 UID 添加保护规则。
   - TUN 包含列表非空且未选 `lo`，或排除列表中选了 `lo` 时，本机流量与 DNS 接管暂停。两个开关显示关闭并禁用，保存其他设置保留原值。重新启用 TUN 并允许 `lo` 后恢复原设置。
   - 默认绕过用户 `dnsmasq`，保留系统 DNS 上游配置，避免 `local` 的查询回到 sing-box。换用其他解析器时请相应调整名单。清空名单后不会自动补回。
4. **停止后**：sing-box 撤掉 TUN、路由规则和 nft 表，Hako 撤掉自己的 nft 表，国内网络立即恢复。

### 3.3.3 服务和存储

常驻管理器通过 LuCI 会话和系统 ubus 提供配置、应用和系统管理。写入使用版本检查和多文件事务。订阅按来源独立下载，校验通过后发布。连续修改由后台任务合并，检查、切换和回退共用一份候选。安装使用新的配置目录，不转换旧版数据。

### 3.4 组件与目录

详见 [项目目录](../README.md#源码结构) 和 [后端设计](openwrt-backend.md)。

### 3.5 界面

| 页面 | 内容 |
| --- | --- |
| 运行状态 | 查看状态、网络、延迟、速度、活动连接和最近事件，切换出站模式、启停和重载服务 |
| 入站配置 | 上方只有内置 TUN。下方可以创建自定义 Mixed、TProxy 并独立管理标签、启停和删除。Mixed 的基本页使用通用 `users` 列表管理多组用户名和密码，删除最后一组并保存后关闭认证。Mixed 和 TProxy 在「监听字段」中编辑 `udp_timeout`，TUN 在「UDP NAT」中编辑。 |
| 出站策略 | 节点和策略组，见下方「出站策略页」 |
| 路由规则 | 规则、规则集和设置使用独立标签。规则列表支持启停、搜索和拖动排序。新增普通规则或逻辑规则后，规则排在自定义列表首位。双击行编辑。两类规则共用匹配条件、反向匹配和动作表单。条件编辑器显示「类型」和「值」，无需输入值的开关条件只展示类型。规则表格分列显示动作和目标。普通规则和逻辑规则使用原生参数名 `invert`、`mode` 和 `rule_set_ip_cidr_match_source`。`route` 和 `bypass` 共用 `final` 的出站选择器，订阅节点使用包含前缀的完整标签，策略组包含 `Global`。`bypass` 另有「不指定」选项。两者在 `outbound` 下以 `route_options` 打开路由选项弹窗。单独选择 `route-options` 动作时，这些字段直接显示在 `action` 下。三个动作都按原生 JSON 结构保存，选项直接写在规则中。选择 `action` 后展示对应的参数，保存时清除不再适用的字段。普通规则每个字段一行，同一字段的多个值在行内编辑，清空条件表示全部匹配。保存时各字段写入同一个 `route_rule`，由 sing-box 按原生规则匹配。逻辑规则用 `and` 或 `or` 组合独立子规则，允许重复字段和子规则反向匹配。路由与 DNS 共用子规则编辑器，普通子规则支持多个条件，逻辑子规则可继续添加普通或逻辑子规则。各层可独立反向匹配，只有最外层设置动作。逐层点击「完成」更新草稿，点击最外层的「保存」才写入配置。规则列表在 `rule_set` 值前标注来源地址或目标地址，匹配来源地址随 `rule_set` 条件保存。路由和 DNS 的 `protocol` 和 `inbound` 支持多选，`clash_mode` 单选现有模式。`source_mac_address` 复用 TUN 的设备选择器，支持按设备名、IP、MAC 搜索和手动添加。DNS 和路由共用接口地址条件，`interface_address` 按接口名分组，`default_interface_address` 直接填写地址列表。两者均可混合填写 IPv4、IPv6 和 CIDR 前缀。路由和 DNS 共用进程、用户、网关 MAC 及 DNS 服务器地址和搜索域条件。两个 DNS 映射按已启用的 `local` 标签分组。路由的 `client` 每行一个客户端名称，`network` 可选 `tcp`、`udp` 和 `icmp`，DNS 的 `network` 仅支持 `tcp` 和 `udp`。主表只显示自定义路由规则，规则与规则集各自保留搜索词。打开「内置路由规则」后查询恢复模板，读取失败仍能查看快照中的内置规则和操作自定义规则。恢复模板按内置出站 ID 解析当前配置中的直连标签。规则集列表展示名称、类型、格式、值。远程规则集显示 URL，本地显示路径，内联只显示顶层规则条数。删除前检查引用。远程和本地的 `format` 默认自动识别，也可选择 `binary` 或 `source`。远程提供 `url`、可选的 `initial_path`、`http_client` 和 `update_interval`（以小时为单位，默认 24，支持小数）。本地提供 `path`。内联在 `type` 和 `tag` 下方展示无头规则表格，可增加、编辑和删除普通规则与逻辑规则。每条普通规则支持多条件，逻辑规则可嵌套 AND / OR，各层均可设置 `invert`。可编辑条件为域名四项、来源和目标 IP 地址段、端口及范围、网络、DNS 查询类型、进程三项与默认接口地址。不提供动作或出站，不引用其他规则集。只有保存规则集时才把完整数组写入 `rules`。DNS 规则和入站配置页的绕过规则集也引用这里的规则集。设置首页只展示 `final`（模板默认 `DIRECT`，可选已启用的具名节点、订阅节点和策略组，包括 `Global`。省略时显示当前出站，主动选择后写入标签）、`default_http_client`（模板明确指定 `HTTP Client`，下拉框只列出已启用的具名客户端。省略时显示当前客户端，没有客户端时显示「未定义 HTTP 客户端」，失效的引用显示原名）和 `default_domain_resolver`（模板默认 `local`）。解析服务器复用拨号字段的候选项和弹窗，允许选择配置了 `detour` 的服务器。只选服务器时写入标签，有附加参数时写入对象。「高级配置」弹窗包含 `auto_detect_interface`、`default_interface`、`default_mark`、`find_process`、`find_neighbor` 和 `dhcp_lease_files`。模板开启自动检测，开启时禁用手动接口输入并保留原值。标记默认留空，支持十进制和十六进制。进程和邻居查找默认关闭。租约文件默认留空，一行一个绝对路径。弹窗点「完成」更新草稿，回到首页点「保存」写入当前配置。 |
| 设备 | 访问控制模式与设备列表 |
| 内核设置 | 二级标签依次为：日志（禁用、级别、时间戳；禁用时隐藏后两项并保留其值）、DNS（基础设置包括 `final`、`strategy`、`optimistic`、`timeout`、`reverse_mapping`、`client_subnet`。`final` 只列出实际可用的解析服务器。`timeout` 以秒为单位，默认 10 秒。开启 `optimistic` 时显示 `optimistic.timeout`，以小时为单位，默认 72 小时。关闭后显示 `disable_cache`、`disable_expire`、`cache_capacity`。切换时保留超时和容量，启用乐观缓存时清除冲突开关。内置 DNS 服务器弹窗仅提供 FakeIP，新增 DNS 服务器可选择 `local` 和远程类型，默认选择 UDP。DNS 服务器主表包含系统 DNS（本地 DNS 可编辑 `type`、`tag`、`prefer_go`、`neighbor_domain` 和拨号字段。UDP、TCP 使用相同的表单，提供 `type`、`tag`、`server`、`server_port` 和拨号字段。TLS 和 QUIC 额外提供 TLS 页签，默认端口为 `853`。HTTPS 和 HTTP/3 共用 TLS 和拨号字段页签，默认端口为 `443`，默认路径为 `/dns-query`，`headers` 与 HTTP 客户端共用输入和校验方式）、DNS 规则（自定义规则与内置规则分表展示，自定义列表支持普通规则、逻辑规则、搜索、启停、复制、删除和拖动排序，与路由复用匹配条件编辑器））、NTP（`enabled`、`server`、`server_port`、`interval`，下方「拨号字段」的「配置…」按钮打开通用表单）、HTTP 客户端（顶层 `http_clients` 的列表。只剩一个时禁止删除。基本页左侧设置标签、HTTP 版本、版本回退和请求头。宽屏下，HTTP 客户端卡片始终占左半栏。HTTP/3 在其下方展示 QUIC，HTTP/2 和 HTTP/3 在右栏展示共用的 HTTP/2 字段。TLS 和拨号字段页使用通用字段表单。拨号字段中的出站 `detour` 和 DNS 服务器 `domain_resolver` 按标签选择，设置出站后其他拨号字段仍可编辑。客户端供路由规则页的默认 HTTP 客户端、规则集的下载方式和 Hysteria2 realm 选用）、sing-box API（编辑本机第一条 API 服务。新建时不预填，监听地址与端口需同时填写，均为空时不生成服务。清空两项后保存，二次确认后删除该服务。左侧面板放在 API 下方，单独控制 `dashboard.enabled`。右侧「监听字段」卡片展示 `listen` 和 `listen_port`，其他参数点击「高级配置」行的「配置…」打开弹窗，复用 Mixed、TProxy 的监听表单）、实验性（再分两个子标签：Clash API（监听地址、密钥、外部面板及其下载地址和下载出站、允许的来源、允许私有网络访问；默认出站模式不在界面上提供）、缓存文件（启用、路径、缓存 ID、保存 FakeIP、保存 DNS 缓存、缓冲区大小和刷新间隔，关闭时隐藏其他参数并保留原值）；都写在 `hako` 里）。只用于生成配置；配置来源为原生 JSON 时不生效 |
| 配置文件 | 创建、导入、本地与远程配置、复制、编辑、导出、查看运行配置和切换。使用中不可删除。 |
| 运行日志 | 日志设置（自动清理、保留天数）；插件日志和内核日志 |
| 插件设置 | 安装及更新 sing-box、接管已有服务、路由器自身的流量及 DNS 开关、绕过用户和用户组及服务、测速地址和超时 |

#### 出站策略页

出站策略页展示本地节点和策略组。策略组菜单可以编辑、复制、删除或测速。配置了订阅的策略组可通过右键菜单的「更新订阅」手动更新。「全部更新」包含隐藏组。

- **策略组**：
  - 列表：名称、类型（手动选择 / 自动测速）、当前出站；可拖动排序。
  - 当前出站是一个按钮，显示当前出站的名称和延迟（参考 Surge）：点击弹出菜单，第一项是「延迟测试」，下面列出全部成员及 sing-box 测得的延迟；手动选择组在菜单里切换，自动测速组只列出。「延迟测试」经 clash API 的 `/group/{name}/delay` 一次并发测完全部成员，测速地址和超时取插件设置页的测速配置；没有响应的显示「超时」，直到再次测通；延迟低于 300 ms 显示绿色，300 到 1000 ms 显示橙色，更高显示红色；当前出站是组时，沿着它的当前出站找到实际的节点，显示那个节点的延迟。
  - sing-box 未运行时当前出站显示「未运行」；运行中但还没有这个组（新加的组）显示「保存并应用后生效」。
  - 全局代理模式时，全局模式路由规则指向的组（默认隐藏的 Global）显示在列表第一行，只能切换当前出站，不能编辑、删除或拖动；其他模式下不显示。
  - 基本信息按 `type` 切换字段和官方文档链接。两类组都提供 `tag` 和 `interrupt_exist_connections`，新组默认关闭中断现有连接。`selector` 的 `default` 默认为「第一个成员」，指定时必须属于当前组。`urltest` 的 `url` 默认使用 `https://www.gstatic.com/generate_204`，支持 HTTP 和 HTTPS。`interval` 和 `idle_timeout` 按分钟填写，默认分别为 3 和 30，前者不能超过后者。`tolerance` 按毫秒填写，接受 0 到 65535 的整数，默认 50。
  - 弹窗左侧展示基本信息，右侧依次展示「成员」和「订阅」卡片，窄屏下纵向排列。成员卡片可分别排序 `outbounds` 和 `include_other_group`。填写 `policy_path` 后显示更新间隔、节点前缀和 User-Agent。
  - 保存时检查循环引用：列出的组若已直接或经其他组包含本组，列表标红并提示「在策略组中发现了循环引用：<组名>」（参考 Surge），不能保存；判断与生成器的防环一致，默认出站也不列出这样的成员。
- **本地节点**（手动添加的节点）：
  - 节点菜单中的「测试延迟」通过 `/proxies/{name}/delay` 只测当前节点。「测试全部」使用 Global 组。两者共用插件设置页的 HTTPS 测速地址和超时。URLTest 组的独立地址仍可使用 HTTP。测速结果优先于旧历史，后续有新记录时再更新。
  - 新建、复制、重命名节点时，按订阅节点加上前缀后的完整标签检查重名。隐藏组和被筛选掉的节点也参与检查。保存和订阅更新共用同一把锁，检查失败时保留原配置和订阅缓存。
  - 列表：名称、协议、服务器（地址:端口）、延迟（任一组测得的结果）；不能拖动排序；增删改。
  - Shadowsocks 分为「基本」「多路复用」「拨号字段」三个标签页。「基本」页左侧填写基本信息，右侧设置插件、网络和 `udp_over_tcp`。选择 `plugin` 后显示 `plugin_opts`。开启 `udp_over_tcp` 后显示 `version`（默认 2），同时禁用「多路复用」标签页。切换标签页保留草稿，保存时只写入生效的字段。
  - VMess、VLESS 和 Trojan 使用「基本」「TLS」「传输层」「多路复用」「拨号字段」五个标签页。基本页左侧显示服务器和认证信息，右侧按协议显示连接选项。VMess 的旧加密选项为 `aes-128-cfb`，VLESS 区分默认和禁用 UDP 包编码，Trojan 密码保留首尾空格。
  - Hysteria2 和 TUIC 使用双栏基本页，共用 TLS、QUIC 和拨号字段表单。TLS 始终开启，隐藏顶层开关。密码和令牌保留首尾空格。
  - Hysteria2 基本页的「端口跳跃」在单端口和端口范围间切换。范围格式为 `起始端口:结束端口`，跳跃间隔默认 30 秒。混淆默认关闭，选择 salamander 或 gecko 后必须填写混淆密码。Gecko 的默认包长范围为 512 到 1200 字节。
  - Realm 页填写 `server_url` 后，必须填写 `realm_id` 和 STUN 服务器，地址和端口设置不再生效。选择 IPv6 时隐藏端口映射，HTTP 客户端沿用共享客户端选择框。
  - TUIC 校验 UUID，心跳默认 10 秒。启用 `udp_over_stream` 时禁用 `udp_relay_mode`，关闭时恢复先前的选择。
  - AnyTLS 使用「基本」「TLS」「拨号字段」三个标签页。空闲会话检查间隔和超时默认 30 秒，最少空闲会话数默认 0。TLS 始终开启。拨号字段保留 `tcp_fast_open`，由内核检查兼容性。
  - NaiveProxy 使用「基本」「拨号字段」两个标签页。基本页提供请求头、UDP over TCP 版本选择和 QUIC 设置。TLS 卡片只提供 `server_name`、`certificate`、`certificate_path` 和 `ech`。按 1.15.0-beta.3 保留 `quic_session_receive_window`。
  - Snell 使用「基本」「拨号字段」两个标签页。v4 支持 HTTP 和 TLS 混淆，v6 使用流量整形。v6 的 `psk` 按 UTF-8 校验 12 到 255 字节。切换版本保留草稿，保存时只写入当前版本适用的字段。
  - SSH 分为「基本」「私钥」「高级」「拨号字段」。端口和用户名预填 22 和 root，允许留空。私钥支持多行内容或文件路径，两者同时填写时内核优先使用内容。高级页提供主机密钥、客户端版本和算法列表。
  - SOCKS 默认启用版本 5，选 4 或 4a 后隐藏密码并在保存时省略。UDP over TCP 可选版本 1 或 2。
  - HTTP 出站的 `version` 默认自动，保存时省略。设置路径或 Host 请求头会使用 HTTP/1，两者不能同时设置。其余自动配置使用 HTTP/2。根据实际版本展示 HTTP/2 或 QUIC 标签页，HTTP/1 不显示传输参数。HTTP/3、禁止回退的 HTTP/2 必须启用 TLS。


设置放在用户处理那件事时会去找的页面上；很少改、偏技术的 sing-box 全局设置放进「内核设置」。

LuCI「服务 → Hako」打开独立的 React 界面。桌面端使用侧边栏，移动端使用抽屉导航。默认打开运行状态页，会话过期后通过 LuCI 重新登录并返回原页面。

带有单位的输入框只填数字。测速间隔、闲置超时和 NTP 间隔使用分钟，规则集与 sing-box API 面板的更新间隔使用小时，容差使用毫秒，日志保留时间使用天。时长按表单单位换算显示，如 `30m` 在更新间隔中显示为 `0.5` 小时。未改动的时长保留原始写法。

菜单包含运行状态、入站配置、出站策略、路由规则、内核设置、配置文件、运行日志和插件设置八页。设备页（访问控制）完成后再加入。

## 4. 环境要求

- OpenWrt 25.12（fw4，apk）
- 依赖：`kmod-tun`、`kmod-nft-queue`（`auto_redirect` 的预匹配用到 nfqueue）、`kmod-nft-socket` 和 `ucode-mod-uloop`（服务绕过）、`kmod-inet-diag`、`ca-bundle`、`ip-full`、`ucode-mod-socket`（经 clash API 设置出站模式，界面也用）
- sing-box ≥ 1.15.0-beta.3。内核单独安装。系统里已有符合版本的 `/usr/bin/sing-box`（官方包或固件自带）时直接使用，不需要另装；否则由用户在「设置」页从 GitHub 安装与 CI 一致的推荐版本，或上传官方发布页的 `sing-box_*_openwrt_<架构>.apk`。官方构建安装后约占 90 MB 存储。
- sing-box 包自带的服务（`/etc/init.d/sing-box`）：Hako 自己运行 sing-box。自带服务只是装着、不运行时（未运行，且没有同时开启开机自启和 `sing-box.main.enabled`），Hako 直接使用；自带服务正在运行或会开机运行时，Hako 不启动，运行状态页提示冲突并提供「由 Hako 接管」，点击后才停止并禁用自带服务、启用并启动 Hako。从 Hako 安装内核属于手动操作，新装包的自带服务会直接禁用。卸载 Hako 后不会自动恢复。

## 5. 项目信息

- 名称：`hako`
- License：GPL-3.0
