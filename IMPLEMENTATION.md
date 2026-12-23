# Hako 实现进度

Hako 的运行和测试基线为 sing-box 1.15.0-beta.3。所有业务页面都由 `/hako/` 下的 React 应用提供，LuCI 提供登录和菜单入口。

状态的含义：

- **已实现**：功能完整可用。
- **部分实现**：能用，但有缺口，缺口写在说明里。
- **未实现**：计划要做，还没有做。
- **不做**：有意不支持，原因写在说明里。

所有已提供的 sing-box 配置表单使用带版本号的原生 JSON 读写接口，启停和订阅等 Hako 扩展保存在 UCI。表格记录表单可编辑的功能。原始 JSON 可以包含更多内核支持的字段。生成器在运行副本上展开订阅和设备设置，完整的存储及覆盖规则见 [配置文件管理](README.md#配置文件)。

## 1. sing-box 配置

### 1.1 日志 [`log`](https://sing-box.sagernet.org/zh/configuration/log/)

**已实现。**

| 字段 | 生成器 | 界面 | 说明 |
| --- | --- | --- | --- |
| `disabled` | 支持 | 内核设置 › 日志 | 关闭日志时隐藏级别和时间戳，保存时保留原值。 |
| `level` | 支持 | 内核设置 › 日志 | |
| `timestamp` | 支持 | 内核设置 › 日志 | |
| `output` | 支持 | 不做 | 内核日志由 Hako 写入 `/var/log/hako/core.log`，运行日志页读取和按天轮转都依赖它；设了 `output` 之后 sing-box 不再输出到控制台 |

### 1.2 DNS [`dns`](https://sing-box.sagernet.org/zh-Hans/docs/configuration/dns/)

**部分实现。**

| 项 | 状态 | 说明 |
| --- | --- | --- |
| `final`、`strategy`、`optimistic`、`optimistic.timeout`、`timeout`、`reverse_mapping`、`client_subnet` | 已实现 | 内核设置 › DNS。默认开启 `optimistic`。开启时显示 `optimistic.timeout`，默认 `3d`，与查询超时 `timeout`（默认 `10s`）分别设置。新模板只预置 `local` 和 `fakeip`，省略 `final` 时使用第一台服务器 `local`。 |
| `disable_cache`、`disable_expire`、`cache_capacity` | 已实现 | 关闭 `optimistic` 后显示。开启时保存会清除这三项。 |
| DNS 服务器：`udp`、`tcp`、`tls`、`quic`、`https`、`h3`、`local`、`fakeip` | 已实现 | 内核设置 › DNS。七种可编辑类型和 NTP 共用拨号字段弹窗。`local` 支持 `prefer_go` 和 `neighbor_domain`。UDP 和 TCP 的默认端口为 `53`，TLS 和 QUIC 为 `853`，HTTPS 和 HTTP/3 为 `443`，后两者的默认路径为 `/dns-query`，请求头复用 HTTP 客户端的列表输入。四种加密类型的 TLS 弹窗均显示已开启且不可关闭的 `enabled`。`fakeip` 仅在独立卡片中管理，可配置 `tag`、`inet4_range` 和 `inet6_range`。IPv4 前缀长度最多为 30，IPv6 最多为 126，至少配置一个地址段。 |
| DNS 服务器：`tailscale` | 已实现 | 通过 `endpoint` 绑定一个 Tailscale 端点，支持 `accept_default_resolvers` 和 `accept_search_domain`。使用独立的基础表单。 |
| DNS 服务器：`dhcp`、`hosts`、`resolved` 等其他类型 | 未实现 | 暂无专用表单，原生 JSON 中的服务器由内核检查。 |
| 默认 DNS 分流 | 已实现 | HTTPS 和 SVCB 返回 `NOTIMP`，A 和 AAAA 返回 FakeIP，其他查询由 `dns.final` 决定。模板不预设 `evaluate` 和路由 `resolve`。 |
| DNS 规则 | 已实现 | 内核设置 › DNS。主表仅展示自定义规则，支持普通规则和逻辑规则、复制、搜索、启停及拖动排序。条件编辑器与路由共用，可按指定接口或默认接口的地址匹配。`dns_server_address` 和 `dns_search_domain` 按已启用的 local 和 Tailscale DNS 服务器标签分组。支持六种 DNS 动作，检查服务器、规则集和预查询响应依赖。`rcode` 和 `response_rcode` 支持名称和十进制数值。`preferred_by` 列出已启用的 `local` 和 `tailscale` DNS 服务器。未提供控件的导入字段原样保留。 |
| 内置 DNS 规则 | 已实现 | 独立表格按当前配置顺序展示内置规则。右侧编辑按钮复用 DNS 规则表单，保存后保留内置标记和位置。「恢复默认规则」经二次确认后按模板替换全部 DNS 规则，保留服务器、DNS 基础设置和 FakeIP 地址段。 |

### 1.3 NTP [`ntp`](https://sing-box.sagernet.org/zh-Hans/docs/configuration/ntp/)

**已实现。**

| 项 | 状态 | 说明 |
| --- | --- | --- |
| `enabled`、`server`、`server_port`、`interval` | 已实现 | 内核设置 › NTP，`interval` 按分钟输入，默认显示 `30`，写入原生配置时带 `m` 单位。 |
| 拨号字段 | 已实现 | 在 `interval` 下方点击「配置…」，弹窗复用 HTTP 客户端的拨号字段表单。拨号字段直接写入 NTP 原生对象，解析器可以使用标签或者带选项的对象。 |

### 1.4 证书 [`certificate`](https://sing-box.sagernet.org/zh/configuration/certificate/)

**未实现。**

### 1.5 端点 [`endpoints`](https://sing-box.sagernet.org/zh-Hans/docs/configuration/endpoint/)

**部分实现。** 「端点配置」支持 WireGuard 的新增、编辑、启停和删除，支持生成密钥对，支持多对等方、UDP NAT 和拨号字段。Tailscale 支持基本、路由、网络、服务和拨号字段，默认按配置和端点 ID 隔离身份目录。右键「登录与状态」使用已配置的 sing-box API，支持浏览器登录、重新认证、退出登录及状态查询。手动端点跟随配置文件，订阅端点由所属策略组管理，使用带前缀的最终标签参与入站匹配、路由和 DNS 引用。后端在合并订阅后检查引用与身份目录冲突。其他类型暂时只读。

### 1.6 入站 [`inbounds`](https://sing-box.sagernet.org/zh/configuration/inbound/)

**部分实现。** 「接管」与「策略」共用卡片和菜单。内置入站只有 TUN，可以添加自定义 Mixed 和 TProxy。三种入站的编辑和启停均通过带版本检查的原生 JSON 接口完成，启停信息保留在 UCI。

| 入站 | 状态 | 说明 |
| --- | --- | --- |
| `tun` | 已实现 | 接管方式 TUN：`auto_route` + `auto_redirect`，接口名、地址、MTU、绕过的地址和规则集 |
| `tproxy` | 已实现 | 「监听字段」复用 sing-box API 的监听组件，`udp_timeout` 在这里按秒编辑。「UDP NAT」只编辑 `udp_mapping`、`udp_filtering` 和 `udp_nat_max`。 |
| `direct`（`dns-in`） | 已实现 | TUN 运行时的内部 DNS 监听，处理网关及本机回环 DNS 请求。 |
| `mixed` | 已实现 | 基本页配置 `tag` 和多用户 `users`，空列表无需认证。监听字段复用通用组件，包含 `udp_timeout`。使用带版本检查的原生 JSON 局部更新，保留已有 TLS 等未编辑字段。运行状态页快捷开关控制第一条可编辑的 Mixed。 |
| `redirect` 和其他入站 | 不做 | M1 不做 redirect 接管 |

### 1.7 出站 [`outbounds`](https://sing-box.sagernet.org/zh/configuration/outbound/)

**已实现。**

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 节点协议：Shadowsocks、VMess、VLESS（含 Reality）、Trojan、Hysteria2（可端口跳跃）、TUIC、AnyTLS、NaiveProxy、Snell、SSH、SOCKS、HTTP | 已实现 | Shadowsocks 的「基本」页支持 UDP over TCP 版本选择，开启后禁用「多路复用」标签页。「拨号字段」标签页复用通用表单。AnyTLS 强制开启 TLS。NaiveProxy 在基本页使用专用 TLS 卡片和 QUIC 选项，复用 UDP over TCP 组件。Snell 按版本 4、6 区分混淆和流量整形。SSH 支持私钥、主机密钥和算法列表。SOCKS 支持 4、4a、5 和 UDP over TCP 版本选择。HTTP 出站支持自动选版、版本回退控制、HTTP/2 和 QUIC 参数。 |
| 策略组 `selector`、`urltest` | 已实现 | 支持隐藏、动态成员、引用组和订阅，按顺序筛选去重后生成原生 outbounds |
| `direct` | 已实现 | 模板自带 |
| Hysteria v1、ShadowTLS（手动添加）、Tor | 不做 | 见设计文档 M1 的节点一节 |

### 1.8 路由 [`route`](https://sing-box.sagernet.org/zh/configuration/route/)

**部分实现。**

| 项 | 状态 | 说明 |
| --- | --- | --- |
| `final`、`default_http_client` | 已实现 | 路由规则 › 设置。模板默认选择内置 `DIRECT`。`final` 只列出具体的出站标签，包括订阅节点和 `Global`。导入配置省略该项时显示当前出站，主动选择后才写入标签。模板通过标签明确选择 `HTTP Client`。导入时未指定客户端则显示当前客户端，已失效的引用显示原名。 |
| `default_domain_resolver` | 已实现 | 模板默认选择 `local`。复用拨号字段的 DNS 候选项和配置弹窗，允许选择配置了 `detour` 的服务器。仅选服务器时输出标签，设置附加参数时输出对象。 |
| `auto_detect_interface`、`default_interface` | 已实现 | 高级配置。按配置文件保存，模板开启自动检测。开启时禁用手动接口输入，保留原值。 |
| `default_mark` | 已实现 | 高级配置。默认留空，支持十进制或十六进制的 32 位无符号整数。 |
| `find_process`、`find_neighbor`、`dhcp_lease_files` | 已实现 | 高级配置。两个开关默认关闭。租约文件默认留空，一行一个绝对路径，保留路径中的空格和逗号。 |
| `default_network_strategy` 等多网卡策略 | 不做 | 表单不展示，保留原生配置。 |
| 内置路由规则 | 已实现 | 规则主表仅展示自定义规则。模板有 4 条内置规则。`sniff`、`hijack-dns`、`clash_mode Direct` 和 `clash_mode Global` 在只读表格中依次显示。匹配条件和参数分列展示，后面依次为动作和出站。需要拒绝 QUIC 或 853 端口时，可手动添加自定义规则。国内域名与国内 IP 直连作为两条预置的自定义规则，可修改、停用、排序或删除。新增普通规则和逻辑规则均置于自定义列表首位，内置规则顺序不变。`rule_set` 在值列标明来源地址或目标地址。恢复前按当前配置的内置直连标签生成模板，并检查出站和规则集。确认后整组替换路由规则及子规则。 |
| 路由规则：匹配条件 | 部分实现 | 普通规则支持多字段编辑。`auth_user` 和正则表达式每行一个完整值，保留空格和逗号。正则语法交给 sing-box 检查。支持 `domain` 系列、`ip_cidr`、`ip_is_private`、`source_ip_cidr`、`source_ip_is_private`、`source_mac_address`、`source_hostname`、`port`、`port_range`、`source_port`、`source_port_range`、`network`、`protocol`、`ip_version`、`inbound`、`auth_user`、`interface_address`、`default_interface_address`、`rule_set`、`rule_set_ip_cidr_match_source`、`clash_mode`、`invert`。`protocol`、`inbound` 支持多选，入站列表包含配置的入站、启用的端点和运行时生成的 DNS 入站。`clash_mode` 从已有模式中单选。`source_mac_address` 与 TUN 共用 MAC 地址选择器。路由 `network` 支持 `tcp`、`udp`、`icmp`。`client` 支持输入客户端名，提供常见 QUIC 客户端建议。与 DNS 共用 `process_name`、`process_path`、`process_path_regex`、`user`、`user_id`、`gateway_mac_address`、`dns_server_address`、`dns_search_domain`。路由 `preferred_by` 支持选择已启用的 WireGuard 和 Tailscale 端点。暂未提供 Wi-Fi 和移动平台专用条件。 |
| 路由规则：逻辑规则 `and` / `or` | 已实现 | 与 DNS 共用子规则编辑器。普通子规则可组合多个匹配字段，逻辑子规则可逐层嵌套，每层可反向匹配。动作由最外层规则设置。子规则按原生数组递归编辑，保存前检查嵌套的规则集及 DNS 服务器引用。 |
| 路由动作 | 已实现 | 普通规则和逻辑规则共用独立的 `action` 选择框。`route` 和 `bypass` 与 `route.final` 共用出站选择器，列出直连、本地节点、启用的端点、带前缀的订阅节点及包括 `Global` 在内的策略组。`route` 必选出站，`bypass` 可选「不指定」。两者在 `outbound` 下方通过 `route_options` 打开配置弹窗。选择 `route-options` 动作时，直接在 `action` 下方展示同一组字段。默认显示 `network_strategy` 为 `default`、`tls_fragment` 为空、`tls_spoof_method` 为 `wrong-sequence`。仅当 `tls_fragment` 为 `segment` 时显示 `tls_fragment_fallback_delay`，填写 `tls_spoof` 后才能选择方法。独立的 `route-options` 未设置其他有效参数时显式写入 `network_strategy: "default"`。已有 TLS 关联值随界面隐藏时保留，切换到不支持的动作时移除。 |
| `reject`、`hijack-dns`、`sniff` | 已实现 | 拒绝方式支持 `default`、`drop` 和 `reply`，`drop` 时隐藏并清除 `no_drop`。DNS 劫持无附加参数。协议探测支持多选 `sniffer` 和设置 `timeout`。 |
| `resolve` | 已实现 | 默认按 DNS 规则解析，也可指定 `server`。复用解析器的六个选项。基线 1.15.0-beta.3 不支持 `route_only`。 |

### 1.9 规则集 [`rule_set`](https://sing-box.sagernet.org/zh/configuration/rule-set/)

**已实现。** 远程、本地、内联三种都可以在规则 › 规则集里增删改。

| 项 | 状态 | 说明 |
| --- | --- | --- |
| `tag`、`type`、`format`、`url`、`path`、`rules`、`update_interval`、`http_client` | 已实现 | 列表展示名称、类型、格式、值。值列显示远程 URL、本地路径或内联规则的顶层条数。删除时检查路由、DNS 和入站引用。远程和本地规则集的 `format` 默认自动识别。按 `.json` 或 `.srs` 识别，其他文件需要手选。远程规则集的更新间隔按小时输入，默认 24，支持小数。保存时自动添加 `h`。远程规则集的 `http_client` 直接选中继承的路由默认客户端。只有单独指定时才保存引用，清空后恢复继承。 |
| `initial_path` | 已实现 | 远程规则集可设置或清空初始文件路径。 |
| 内联无头规则 | 已实现 | 与 DNS 和路由规则共用子规则编辑器，提供 16 个匹配字段、反向匹配和多层 AND / OR 分组。读取单条对象或数组，保存为原生规则数组。内联规则不包含动作、出站和规则集引用。 |
| 国内域名 `geosite-cn` 和国内 IP `geoip-cn` | 已实现 | SagerNet 远程二进制规则集，CI 分别更新随包附带的 `initial_path` 文件，sing-box 按 `24h` 间隔更新。按域名和真实 IP 分别匹配直连，TUN 地址排除只使用 IP 规则集。 |

### 1.10 HTTP 客户端 [`http_clients`](https://sing-box.sagernet.org/zh/configuration/shared/http-client/)

**部分实现。** 内核设置 › HTTP 客户端可以增删改，最后一个客户端不能删除。新配置预置一个 `HTTP Client`，显式设置 `version` 为 `2`，`route.default_http_client` 指向 `HTTP Client`。

| 项 | 状态 | 说明 |
| --- | --- | --- |
| `tag`、`version`、`disable_version_fallback`、`headers`、出站（拨号字段 `detour`） | 已实现 | |
| HTTP/2 与 QUIC 字段 | 已实现 | 「基本」左侧为 HTTP 客户端，HTTP/3 时在其下方展示 QUIC。右侧在 HTTP/2 和 HTTP/3 时展示 5 个共享字段，HTTP/1.1 时留空。 |
| 客户端 TLS 与拨号字段 | 已实现 | TLS 页保留原生 `enabled` 开关，默认关闭，其他字段可直接编辑。未配置参数或仅有 `enabled: false` 时，保存时省略 `tls` 对象。ECH、uTLS 和 Reality 开启后才显示详情。uTLS 的 `fingerprint` 默认为 `chrome`，开启 Reality 时锁定开启 uTLS。HTTP/3 隐藏 uTLS 和 Reality，保留其配置。出站和 DNS 服务器按标签选择。 |

### 1.11 服务 [`services`](https://sing-box.sagernet.org/zh/configuration/service/)

**部分实现。**

| 项 | 状态 | 说明 |
| --- | --- | --- |
| `api`：监听、端口、密钥、允许的来源、允许私有网络、面板 | 已实现 | 内核设置 › sing-box API。表单不预填。监听地址和端口均填写后生成服务，清空两项后保存并确认删除。面板开关对应 `dashboard.enabled`。`update_interval` 按小时显示，支持小数。右侧「监听字段」直接展示 `listen` 和 `listen_port`，其余字段从「高级配置」打开弹窗。Mixed、TProxy 在独立标签页展示全部监听字段。 |
| `api` 的 TLS 字段和更多字段 JSON | 部分实现 | 可以通过本机 JSON 配置，界面保存时原样保留 |
| 其他服务（DERP、resolved、ssm-api 等） | 未实现 | |

### 1.12 实验性 [`experimental`](https://sing-box.sagernet.org/zh/configuration/experimental/)

**部分实现。**

| 项 | 状态 | 说明 |
| --- | --- | --- |
| `cache_file`：`enabled`、`path`、`cache_id`、`store_fakeip`、`store_dns` | 已实现 | 内核设置 › 实验性。关闭时隐藏其他缓存参数，保留已保存的值。 |
| `cache_file` 的 `buffer_size`、`flush_interval` | 已实现 | sing-box 1.15 起可用。留空时由内核使用默认值（1MB、禁用定时刷盘） |
| `clash_api`：监听地址、密钥、面板目录、下载地址、下载出站、允许私有网络 | 已实现 | 内核设置 › 实验性。Hako 要求填写 `external_controller`，默认 `127.0.0.1:9090`。表单与本机 JSON 保存时校验 IPv4、带方括号的 IPv6 或主机名，端口范围为 1–65535。`secret` 可留空。 |
| `clash_api`：`default_mode` | 已实现 | 默认值为 Rule，内核设置中隐藏。运行时切换出站模式使用 `main.mode` |
| `clash_api`：`access_control_allow_origin` | 已实现 | 内核设置 › 实验性，逐行添加或移除来源，留空时使用内核默认值 |
| `v2ray_api` | 未实现 | |

## 2. Hako 自己的功能

| 功能 | 状态 | 说明 |
| --- | --- | --- |
| 运行 | 已实现 | procd 托管 sing-box，崩溃后自动拉起；启动前 `sing-box check`，不通过不启动；重载失败保留旧配置 |
| 内核安装 | 已实现 | 在插件设置页从 GitHub 安装与 CI 一致的推荐版本，下载后校验 SHA256。也可上传官方 APK，页面显示安装输出 |
| 查看生成的配置 | 已实现 | 选中配置后点「运行配置…」查看合并结果和生成器的警告。 |
| 出站模式 | 已实现 | 规则判定 / 全局代理 / 直接连接，在出站策略页切换 |
| 透明代理（TUN） | 已实现 | 默认使用 TUN 自动路由和重定向。内置入站支持编辑与启停。 |
| TProxy 自动接管 | 不做 | 可添加独立的 TProxy 监听。用户自行配置 nftables 和策略路由。 |
| DNS 接管 | 已实现 | LAN 的普通 DNS 由 sing-box 处理。本机 TCP/UDP 53 端口的接管可单独关闭。 |
| 路由器自身 | 已实现 | TUN 下分别控制本机流量和 DNS，支持绕过用户、用户组和服务。默认绕过 dnsmasq 用户。 |
| IPv6 接管 | 已实现 | TUN 默认双栈，按入站地址决定接管范围。IPv6 防泄露尊重原生排除网段。 |
| 访问控制（按设备 IP 或 MAC 设黑名单或白名单） | 部分实现 | TUN 支持按源 MAC 地址包含或排除设备，联动网关 DNS 和 IPv6 防泄露规则。支持搜索已发现的设备及手动添加 MAC 地址。按来源 IP 限制接管和 TProxy 设备过滤暂未实现。 |
| 订阅 | 已实现 | 每个策略组用 policy_path 引入订阅，支持手动更新和每小时检查定时更新 |
| 配置文件（多份配置） | 已实现 | 配置文件页新建、切换、删除、重命名、导出、导入 |
| 日志 | 已实现 | 按天轮转和自动清理；运行日志页设置自动清理和保留天数，查看当天的插件日志和内核日志 |
| 测速设置 | 已实现 | 插件设置页 |
| 配置迁移 | 已实现 | `migrate.uc` 迁移旧 UCI 格式，`native-migrate.uc` 迁移至原生 JSON 和存储版本 11。 |
| 回归测试与 CI | 已实现 | `tests/run.sh` 覆盖原生配置编辑、生成器和迁移。CI 运行前端原生读写测试后构建并打包 |
| 分享链接导入、订阅格式转换（Clash、分享链接、base64） | 不做 | M1 不做 |

## 3. 界面（`/hako/`）

| 页面 | 状态 | 说明 |
| --- | --- | --- |
| 登录 | 已实现 | 沿用 LuCI 的登录：LuCI「服务 › Hako」把 LuCI 的会话交给界面再打开它；没有会话或会话失效时回 LuCI 登录，登录后回到原来的页面；没有退出 |
| 运行状态 | 部分实现 | 参照 Surge：最近事件、代理端口开关；网络、配置、出站模式、外部 IP；延迟（当前节点、网关、DNS）；上传和下载速度及曲线（页面打开后的）；活动连接、设备、路由器自身、DHCP 设备；运行状态和启停、出站模式切换；sing-box 不能启动时提示并链接到设置。缺按天和按月的流量统计、直连和代理分开计、按设备、域名、策略排行（需要常驻采集进程） |
| 入站配置 | 已实现 | 内置 TUN 和自定义监听独立启停。Mixed 与 TProxy 支持新增、编辑和删除。 |
| 出站策略 | 已实现 | 节点、策略组（含订阅）、延迟测试、出站模式切换 |
| 路由规则 | 已实现 | 规则、规则集、设置三个标签 |
| 内核设置 | 部分实现 | 日志、DNS、NTP、HTTP 客户端、sing-box API、实验性六个标签；缺口见第 1 节 |
| 配置文件 | 已实现 | 支持本地和远程 JSON、复制、重命名、删除、切换、检查并保存、查看和导出原始及运行 JSON。可单独编辑本机配置。 |
| 运行日志 | 已实现 | 日志设置（自动清理、保留天数），插件日志和内核日志两个标签，每 3 秒刷新，「清空」只清空显示 |
| 插件设置 | 已实现 | sing-box 版本和编译标签、安装和更新，自带服务在用时「由 Hako 接管」。路由器自身的流量及 DNS 接管与绕过名单、测速 |
| 设备 | 未实现 | 设计稿在「规划中」，还没加入菜单 |

## 4. 验证

| 项 | 状态 | 说明 |
| --- | --- | --- |
| x86_64 实机（N100）跑通透明代理 | 已验证 | TUN 模式 |
| arm64 实机跑通透明代理 | 未验证 | 设计文档 M1 的完成标准 |
| 停止服务后路由、nft 规则和 DNS 恢复原状 | 未记录 | |
| 访问控制生效 | 部分实现 | TUN 接口和 MAC 范围可配置，防火墙回归测试覆盖包含、排除、互斥和清空。 |
