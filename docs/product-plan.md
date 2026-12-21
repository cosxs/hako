# Hako 产品规划

> 在 OpenWrt 上运行 sing-box 的简约客户端。

## 1. 理念

- **UCI 是唯一真相**：用户用表单描述节点、策略组和接管方式，存进 UCI；Hako 每次启动时生成 sing-box 配置。生成结果只读，可以查看但不用手改。
- **原生 JSON 作为可选项**：在「配置文件」页选用一份 sing-box JSON 时，原样运行，不经过生成器。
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
| 生成器 | 从 UCI 生成 sing-box 配置，写入 `/var/run/hako/config.json`；界面可查看生成结果 |
| 节点 | 手动添加、编辑、删除。支持 Shadowsocks、VMess、VLESS（含 Reality）、Trojan、Hysteria2（可端口跳跃）、TUIC、AnyTLS、NaiveProxy、Snell（v4/v5、v6）、SSH、SOCKS、HTTP；全部 12 种协议共用节点编辑器和拨号字段表单；Hysteria v1、ShadowTLS（只是给其他节点包一层 TLS 的前置，不单独使用；订阅里的 ShadowTLS 节点照常保留，订阅策略不会把它加入）、WireGuard（sing-box 1.11 起只能作为 endpoint）、Tor（需另装 tor）、bridge（三层转发）不做；订阅里的 WireGuard 等 endpoint 节点照常使用 |
| 策略组 | 手动选择或自动测速。支持手动排序、展开其他组、包含本地代理、引入订阅、正则筛选和隐藏策略组。 |
| 出站模式 | 规则判定 / 全局代理 / 直接连接，运行时切换；全局代理时国内 IP 也走代理 |
| 透明代理 | 一个总开关，接管局域网和路由器自身的流量。接管方式二选一：TUN（sing-box 的 `auto_route` + `auto_redirect`，规则由 sing-box 设置）或 TProxy（Hako 设置 nft 规则和策略路由）；局域网设备和路由器自身的 DNS 由 sing-box 应答，本地域名交还 dnsmasq，dnsmasq 的配置不改动；默认只接管 IPv4，可开启 IPv6 接管 |
| 访问控制 | 按设备（IP 或 MAC）设置黑名单或白名单 |
| 绕过与分流 | 局域网和保留地址绕过。公网地址查询先返回 FakeIP，连接时按域名匹配 `geosite-cn`，已知的真实地址按 `geoip-cn` 匹配。规则模式下两者命中均直连，其余走 Final。 |
| 订阅 | 每个策略组可填写一个订阅地址，支持手动和定时更新，以及通过其他策略组复用节点。 |
| 配置文件 | 配置都基于内置模板新建（见 3.1），设置页编辑当前配置 |
| 日志 | 日志设置在页面上方：自动清理（默认开启）、保留天数（默认 7 天）、内核日志级别；下方插件日志和内核日志分两个标签，只显示当天的日志并自动刷新，「清空」只清空显示、不删除文件；后台按天保存，每天零点轮转 |

**M1 不做**（之后再定）：分享链接导入、订阅的格式转换（Clash、分享链接、base64）、redirect 接管模式、自定义 JSON 片段（DNS 规则除外）。

**完成标准**：在 x86_64 虚拟机和一台 arm64 真机上，只用表单添加一个节点就能跑通透明代理；访问控制生效；停止服务后路由、nft 规则和 DNS 都恢复原状。

## 3. 设计

### 3.1 配置

> **基线版本**：插件还在开发阶段，只有一台实机（N100），这一版的配置结构作为基线，不为之前的版本写迁移：`main.config_version` 从 `1` 重新开始，`migrate.uc` 的旧步骤全部删掉，实机重装默认配置。此后改动默认值，照 3.3.3 逐级加迁移步骤。

设置分两层，参考 Surge：**设备设置**跟着路由器走，切换配置不受影响；**配置内容**跟着配置走，策略、规则和内核设置页编辑的就是当前使用的配置。

| 层级 | 内容 | 存放 |
| --- | --- | --- |
| 设备设置 | 启用、当前配置（`main.profile`）、出站模式、接管（TUN / TProxy、DNS 入站、代理端口、绕过）、访问控制、Clash API 与缓存文件、插件设置（路由器自身、测速）、日志保留 | `/etc/config/hako` |
| 配置内容 | 节点、策略组、路由规则、规则集、默认出站等路由设置、DNS、sing-box 日志级别、NTP | 每份配置一个 UCI 包 `/etc/config/hako_<标识>` |

每份配置是一个配置包，都基于插件内置的模板 `/usr/share/hako/template/hako_template` 新建，设置页编辑当前配置；节点和订阅都在策略页增删改（订阅见 3.1.1）。

- **配置名与标识**：配置名可以是任意文字（去掉首尾空格后不能为空，也不能和已有的重名），只用来显示，存在包里 `config profile 'profile'` 的 `title`。内部标识在新建时自动取当前的毫秒时间戳（13 位，被占用时加 1），用作包名 `hako_<标识>` 和订阅的下载目录名，`main.profile` 记的也是它；没有 `title` 时显示标识（如 `default`）。
- **默认配置**：首次安装由模板创建 `hako_default` 并设为当前配置。它和其他配置一样可以编辑、删除；需要时随时可以再基于内置模板新建。
- **删除**：使用中的配置不能删除；删除配置时，它的订阅下载的内容一起删掉。
- 之前的原生 JSON 配置（`/etc/hako/profiles/*.json`，上传、粘贴、编辑 JSON）不再支持，界面上的「查看」只显示生成的 JSON。

运行的配置由当前配置和设备设置生成（`generate.uc`），写入 `/var/run/hako/config.json`，经 `sing-box check` 后运行。

#### 3.1.1 策略组的成员和订阅

每个 `selector` 或 `urltest` 都能配置一个 `policy_path`。多个组复用同一个订阅时，在一个组里配置地址，其他组通过 `include_other_group` 引入它的成员。提供订阅的组可以设为隐藏，在「显示隐藏组」中管理。路由规则和拨号字段直接引用策略组。

成员按下列顺序合并，重名时保留第一次出现的位置。

1. `outbounds` 中手动排列的出站。引用其他策略组会保留该组的选择或测速行为。
2. `include_other_group` 引入其他组已经解析的成员，支持递归。组内显式列出的子组保留为一个成员。
3. `include_all_proxies` 启用后引入本地代理节点，排除直连、策略组、ShadowTLS 和订阅节点。
4. `policy_path` 下载的 sing-box JSON 中可用的节点。

`policy_regex_filter` 只筛选第 2 到 4 项，忽略大小写。来自订阅的节点按原名匹配。仅内置的 `global` 组自动收集本地代理、直连和可见组，普通组的 `hidden` 控制日常显示。

订阅只提取 `outbounds` 和 `endpoints` 中的节点，跳过 direct、block、dns、selector 和 urltest。ShadowTLS 可被其他节点引用，不单独加入成员。填写 `external_policy_name_prefix` 后节点名为「前缀 · 原名」，否则保留原名。同一订阅内的 `detour` 随此前缀更新，无法解析的 `domain_resolver` 回落到当前配置的默认解析器。不同来源的节点标签冲突会阻止保存，需调整前缀。

版本 8 将旧订阅原地转换为同名的普通策略组，保留 section 名、缓存、节点前缀和更新间隔。旧的 `include` 和 `filter` 分别迁移为 `include_other_group` 和 `policy_regex_filter`。

> **技术验证结论**（OpenWrt 25.12 容器，sing-box 1.14.3）：`tun` 入站的 `auto_route` + `auto_redirect` 能接管局域网设备和路由器自身的流量。TCP 经 nftables 重定向，UDP 经策略路由进入 TUN；sing-box 自建 `inet sing-box` 表，与 fw4 互不影响，重启防火墙不丢接管，停止后清理干净。节点不可用时流量不会泄露为直连。TProxy 由 Hako 自建 `inet hako` 表和策略路由，同样逐项验证通过。

### 3.2 数据模型（`/etc/config/hako` 与 `/etc/config/hako_<标识>`）

原则：**所有配置都来自 UCI**，生成器里不写任何具体的值，只负责翻译和必要的计算。

下面的 section 按 3.1 分在两个包里：类型为 `hako`（`main`、`logs`、`latency`、`router`、`firewall`）、`inbound`、`experimental` 的属于设备设置，在 `hako`；其余（`profile`、`log`、`dns`、`dns_server`、`dns_rule`、`ntp`、`route`、`rule_set`、`http_client`、`outbound`、`route_rule`、`route_subrule`）属于配置，在当前配置的包里。软件包附带的默认值也分两份：`hako.conf` 是设备设置，`template/hako_template` 是新建配置时复制的模板（装到 `/usr/share/hako/template/`，这个目录本身可以当 UCI 目录读）。设备设置引用的规则集（如 `route_exclude_address_set`、`firewall.bypass_rule_set` 的 `cn_ip`）在当前配置里查找。界面上，接管、设置和日志页编辑 `hako`；策略、规则和内核设置页编辑当前配置的包，内核设置的「实验性」（Clash API、缓存文件）和接管页的 DNS 模式、FakeIP 地址段例外，分别写到另一个包。ACL 用 `hako_*` 放行所有配置包。

命名约定：
- **能用 sing-box 的就以 sing-box 为准**：section 类型是 sing-box 的顶层键（数组元素用单数，如 `outbound`、`route_rule`），section 名是下一层的键或元素的内部标识，option 沿用 sing-box 字段名，嵌套字段用 `_` 连接（`tls.server_name` → `tls_server_name`）。
- **Hako 自己加的概念参考 mihomo 命名**：`hidden`。
- 引用（`outbounds`、`default`、`final`、`outbound`、`detour`、`server`、`domain_resolver`、`default_domain_resolver`、`rule_set`、`route_exclude_address_set`、`http_client`）可以写 section 名或 tag，先按 section 名查找；策略组的 `outbounds`、规则的 `outbound` 和 `final` 还可以写订阅（订阅策略），策略组也可以写订阅里的节点名（见 3.1.1）；节点 `dial_fields` 里的 JSON 原样使用，只能写 tag。
- DNS 服务器等 UCI 里的 `detour` 不能指向 direct 类型的出站（sing-box 会报错），生成时忽略并给出警告；留空就是直连。
- 生成器按字段类型表转换布尔、数字和列表；表中没有的 option 会被跳过并给出警告。

下面是软件包附带的默认值，加上若干示例：

```
config hako 'main'                 # Hako 自身的设置
    option config_version '8'      # 配置格式的版本，升级时由迁移脚本逐级更新（1：基线，见 3.1；
                                   # 2：订阅从「订阅配置」改为配置包里的 config subscription，见 3.1.1；
                                   # 3：被引用的匿名 section 起名；4：国内 IP 改为远程的 geoip-cn；
                                   # 5：显示路由规则；6：默认持久化 DNS 缓存；7：路由器自身接管设置，8：策略组内嵌订阅）
    option enabled '0'
    option profile 'default'       # 当前配置的标识，即配置包 hako_<标识>
    # option mode 'Global'         # 出站模式：在活动页选择后立即写入并重载，由 Hako 经 clash API 设到 sing-box；
                                   # 也决定国内 IP 是否绕过 TUN；没有时取 clash_api.default_mode

config hako 'logs'                 # Hako 的日志管理
    option auto_clean '1'          # 自动清理按天保存的旧日志
    option retention_days '7'      # 保留天数（含当天）

config hako 'router'               # 设置 › 路由器自身，适用于所有配置
    option proxy '1'               # 接管路由器自身的普通流量
    option dns '1'                 # 单独接管本机 TCP/UDP 53
    list bypass_user 'dnsmasq'     # 任一名单匹配即同时绕过本机流量和 DNS 接管
    # list bypass_group 'ntp'      # 套接字所属组
    # list bypass_service 'cron'   # procd 服务名，匹配 cgroup v2 的 services/cron

config hako 'latency'              # 测速，Hako 自己的概念；设置页「测速」，默认为空段
    # option url ''                # 手动延迟测试地址
                                   # 策略页创建的 urltest 组单独配置 url，留空使用 sing-box 默认地址
    # option timeout '5s'          # 手动测速的超时，sing-box 时长写法（界面按秒填），最多 15 秒；自动测速组的超时由 sing-box 固定

config profile 'profile'           # 示例：配置包里的这一段（在 hako_<标识> 里，不在 hako 里），Hako 自己的概念，生成器不读
    option title '家里'             # 配置名，任意文字，只用来显示

config outbound 'airport_a'
    option tag '机场 A'
    option type 'selector'
    option hidden '1'
    option policy_path 'https://example.com/sing-box.json'
    option update_interval '24h'   # 0 表示仅手动更新
    option external_policy_name_prefix 'A'
    # option user_agent ''         # 留空时自动选择

config log 'log'                   # → log
    # option disabled '1'          # 关闭日志：sing-box 启动后不再输出，日志页看不到内核日志
    option level 'warn'            # info 及更低级别会为每个连接记录日志
    option timestamp '1'

config dns 'dns'                   # → dns
    # option final 'local'         # 默认省略 final，使用第一台 DNS 服务器 local
    # option strategy 'as_is'      # 留空等同于 as_is，不限制地址族
    option optimistic '1'          # Hako 默认开启乐观缓存
    # option optimistic_timeout '3d'  # 乐观缓存允许使用过期记录的最长时间
    # option timeout '10s'         # 全局查询超时，各条规则可单独覆盖
    # option reverse_mapping '0'
    # option client_subnet ''      # 单个 IP 地址或 CIDR 前缀
    # 关闭 optimistic 后可设置 disable_cache、disable_expire 和 cache_capacity

config dns_server 'local'          # 系统 DNS，默认只写 tag 和 type
    option tag 'local'
    option type 'local'            # local | udp | tcp | tls | quic | https | h3 | fakeip
    # option prefer_go '1'         # 默认关闭
    # list neighbor_domain '.'     # 单标签主机名
    # list neighbor_domain '.lan'  # 每个后缀以点开头
    # option dial_fields '{"connect_timeout":"3s"}'  # 复用 NTP 的拨号字段弹窗
                                   # UDP / TCP 使用 server、server_port 和 dial_fields，端口默认写入 53。
                                   # 直连域名时须在 dial_fields 中指定 domain_resolver。
                                   # TLS / QUIC 默认端口 853，使用相同的拨号字段，另有 TLS 弹窗。
    # option tls_fields '{"server_name":"dns.example.org"}'  # 加密 DNS 自动启用 TLS，省略顶层 enabled
                                   # HTTPS / HTTP/3 的默认端口为 443，与 TLS / QUIC 共用 TLS 和拨号字段弹窗。
    # option path '/dns-query'     # HTTPS / HTTP/3 的默认路径
    # list headers 'X-Test: value' # 每行一个请求头，同名的多个值合并成数组

config dns_server 'fakeip'         # 在「内核设置 › DNS」的独立 FakeIP 卡片中配置，列表中不显示
    option tag 'fakeip'
    option type 'fakeip'
    option inet4_range '198.18.0.0/15'
    option inet6_range '2001:2::/48' # IPv4 和 IPv6 地址段至少填一项，前缀长度分别不超过 30 和 126

# Keep service-binding address hints from bypassing the FakeIP mapping.
config dns_rule
    option comment '拒绝服务绑定地址提示'
    list query_type 'HTTPS'
    list query_type 'SVCB'
    option action 'predefined'
    option rcode 'NOTIMP'

config dns_rule
    option comment '公网地址查询返回 FakeIP'
    list query_type 'A'
    list query_type 'AAAA'
    option server 'fakeip'
    option rewrite_ttl '30'

config ntp 'ntp'                   # → ntp；系统已有 sysntpd，默认关闭
    option enabled '0'
    option server 'time.apple.com'
    option server_port '123'       # sing-box 默认值
    option interval '30m'          # 输入带单位的时长
    # option dial_fields '{"domain_resolver":"local"}'  # 可选，复用 HTTP 客户端的拨号字段表单

config experimental 'clash_api'    # → experimental.clash_api；删除此 section 即关闭
    option external_controller '127.0.0.1:9090'
    option secret ''
    option default_mode 'Rule'     # 固定为 Rule，界面不提供；实际模式由活动页的出站模式（main.mode）决定
    # option external_ui '/etc/hako/ui'     # Web 面板目录，经 /ui 访问；相对路径基于 /var/run/hako（重启清空）；为空时下载
    # option external_ui_download_url ''    # 面板的 ZIP 地址，默认 Yacd-meta
    # option external_ui_download_detour 'proxy'  # 下载面板的出站，按 section 名或 tag；默认走默认出站
    # list access_control_allow_origin 'http://127.0.0.1'  # CORS 允许的来源，默认全部
    # option access_control_allow_private_network '1'

config experimental 'cache_file'   # → experimental.cache_file，保存出站模式、各组的选择与 FakeIP 映射
    option enabled '1'            # 新装默认开启，缺少此项时按内核默认值关闭
    option path '/etc/hako/cache.db'  # 也接受相对路径，基于 /var/run/hako（重启清空）
    option store_fakeip '1'
    # option cache_id ''           # 同一文件里分开存放本配置的数据
    option store_dns '1'           # 默认保存 DNS 缓存，关闭时显式写入 0
    # option buffer_size '1MB'     # 写缓存大小（1.15 起），留空使用内核默认值 1MB
    # option flush_interval '5m'   # 自动刷盘间隔（1.15 起），留空默认禁用

config inbound 'tun'               # → inbounds[]；enabled 即接管总开关，默认开启（TUN）
    option enabled '1'
    option type 'tun'              # tun；TProxy 见下面的 'tproxy' 段
    option tag 'tun-in'
    option interface_name 'hako-tun'
    list   address '172.19.0.1/30'
    option auto_route '1'
    option auto_redirect '1'
    list   route_exclude_address '10.0.0.0/8'     # 保留地址，与 TProxy 默认值相同（IPv4 10 项 + IPv6 4 项）
    list   route_exclude_address 'fd00::/8'   # 实际在用的 ULA
    list   route_exclude_address_set 'cn_ip'  # TUN 仅排除真实 IP 地址段，不加入域名规则集

config route 'route'               # → route
    option final 'final'           # 未命中规则时走 Final 组，选择「第一个出站」则省略该项
    option default_domain_resolver 'local'   # 直连和代理节点地址按需使用的解析器，独立于 dns.final
    # option default_domain_resolver_fields '{"strategy":"prefer_ipv4","timeout":"5s"}'  # 可选，生成时合并服务器标签
                                            # auto_detect_interface 不是选项：生成器总是开启，出站绑定物理网卡，接管时避免回环
    # option find_process '1'               # 主动查找本机进程路径，默认关闭
    # option find_neighbor '1'              # 主动解析局域网设备的 MAC 和主机名，默认关闭
    # list dhcp_lease_files ''              # 默认不写：sing-box 自动探测 /tmp/dhcp.leases（OpenWrt 的 dnsmasq）等租约文件
    # option default_http_client ''   # 远程规则集默认的下载方式；模板留空，即第一个 HTTP 客户端（内置的 HTTP Client）

config rule_set 'cn_ip'            # → route.rule_set[]；SagerNet/sing-geoip 的国内 IP，照 sing-box 文档的写法
    option tag 'geoip-cn'
    option type 'remote'           # local | remote | inline
    # option format 'binary'       # 自动识别时不写。按 path / url 的扩展名（.srs / .json）判断
    option url 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs'
    option update_interval '24h'   # sing-box 自己下载、更新并存进缓存文件
    option initial_path '/usr/share/hako/rule-set/geoip-cn.srs'  # 还没有缓存时先用：随软件包附带，CI 打包时下载的最新版
    # http_client：下载方式，留空即默认 HTTP 客户端
    # local：option path
    # inline：option rules '[{"network":["tcp"],"port":[443]}]'  # 无头规则表格保存为 JSON 数组

config rule_set 'cn_site'
    option tag 'geosite-cn'
    option type 'remote'
    option url 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-cn.srs'
    option update_interval '24h'
    option initial_path '/usr/share/hako/rule-set/geosite-cn.srs'

config inbound 'tproxy'            # TProxy 接管时启用，'tun' 关闭
    option enabled '0'
    option type 'tproxy'
    option tag 'tproxy-in'
    option listen '::'
    option listen_port '7893'

config inbound 'dns_in'            # 接管时启用（TUN 和 TProxy）：防火墙把局域网的 DNS 查询（包括发给路由器的）重定向到这里
    option enabled '1'
    option type 'direct'
    option tag 'dns-in'
    option listen '::'
    option listen_port '1053'

config inbound 'mixed'             # 代理端口：局域网设备手动设置的 HTTP / SOCKS5 代理，与接管互相独立，默认关闭
    option enabled '0'
    option type 'mixed'
    option tag 'mixed-in'
    option listen '::'               # 防火墙的 WAN 区域默认拒绝入站，外网连不进来
    option listen_port '7890'
    # option username ''           # 用户名和密码都填时生成 users，否则不需要密码
    # option password ''

config hako 'firewall'             # Hako 为 TProxy 设置的防火墙与策略路由（TUN 不用）
    option ipv6 '0'                # Hako：TProxy 是否接管 IPv6；DNS 的解析策略在内核设置中单独配置
    list   interface 'lan'         # 从这些接口进入的流量被接管
    list   bypass_address '10.0.0.0/8'   # 保留地址，共 10 项
    list   bypass_address6 'fd00::/8'    # 绕过的 IPv6 地址（共 4 项）；不接管 IPv6 时其余 TCP/UDP 拒绝；fd00::/8 是实际在用的 ULA
    option mark '0x6f62'           # 要交给 TProxy 的包
    option output_mark '0x6f63'    # sing-box 自己的连接（生成为 route.default_mark）
    option route_table '233'
    option rule_priority '1100'

config http_client 'http_client'   # 新配置预置一个 HTTP 客户端，显式选择 HTTP/2
    option tag 'HTTP Client'       # 路由默认使用第一个 HTTP 客户端。界面禁止删除最后一个客户端。
    option version '2'

config http_client 'via_proxy'     # 示例 → http_clients[]，供远程规则集和 Hysteria2 realm 发请求
    option tag 'via-proxy'
    option version '2'             # HTTP 版本 1 / 2 / 3，留空为 2
    option disable_version_fallback '0'  # 不自动回退到更低的 HTTP 版本
    list   headers 'User-Agent: sing-box'  # 请求头，"名称: 值"
    option initial_packet_size ''  # QUIC 字段，只在版本 3 生成：initial_packet_size、disable_path_mtu_discovery
    option idle_timeout ''         # HTTP2 字段，版本 2、3 生成：idle_timeout、keep_alive_period、
                                   # stream_receive_window、connection_receive_window、max_concurrent_streams
    option tls_fields ''           # TLS 字段，JSON 对象 → tls
    option dial_fields '{"detour": "Proxy"}'  # 拨号字段，JSON 对象，原样合并；经哪个出站就写在 detour 里，留空为直连

config service 'dashboard'         # 示例 → services[]，只提供 sing-box API（type 固定为 api，不存）；
    option enabled '1'             # 其他服务类型不提供
    option tag 'API'
    option listen '127.0.0.1'
    option listen_port '9091'      # 必填，没有时跳过并警告
    option secret ''
    list   access_control_allow_origin ''
    option access_control_allow_private_network '0'
    option dashboard '1'           # 面板 → dashboard 对象，经 /dashboard/ 访问；dashboard_path、dashboard_download_url、
                                   # dashboard_http_client（按 section 名）、dashboard_update_interval
    option tls_fields ''           # TLS 字段，JSON 对象 → tls
    option extra_fields ''         # 其余字段，JSON 对象，原样合并并覆盖上面的字段（如监听字段）

config outbound 'direct'           # → outbounds[]
    option tag 'Direct'
    option type 'direct'
    option hidden '1'              # mihomo：不在策略页的策略组、节点列表中显示，仍可在各处选用

config outbound 'hk01'             # 节点示例
    option tag '香港 01'
    option type 'vless'            # direct | shadowsocks | vmess | vless | trojan | hysteria2 | hysteria | tuic | anytls
                                   # | naive | snell | ssh | socks | http
    option server 'example.com'
    option server_port '443'
    option uuid '…'
    option tls_enabled '1'
    option tls_fields '{"server_name":"example.com","alpn":["h2"]}'
                                   # VMess、VLESS 和 Trojan 读取旧的 TLS 选项，同名字段以 tls_fields 为准。
                                   # 保存时保留 tls_enabled，其他 TLS 设置合并进 tls_fields，包括 uTLS、Reality 和未展示的键。
                                   # transport_type 留空为 TCP，可选 http、ws、httpupgrade、grpc 和 quic。
                                   # http 支持 transport_host 列表、transport_path 和 transport_method。
                                   # httpupgrade 使用单个 transport_host 和 transport_path。旧列表沿用第一项。
                                   # ws 支持 transport_path、transport_max_early_data、transport_early_data_header_name。
                                   # http、ws、httpupgrade 的 transport_headers 按行填写 "名称: 值"，同名项合并成数组。
                                   # grpc 支持 transport_service_name 和 transport_permit_without_stream。
                                   # http、grpc 均支持 transport_idle_timeout 和 transport_ping_timeout。
                                   # hysteria2：obfs_type/password，gecko 另有 obfs_min_packet_size/max_packet_size；hop_interval_max、
                                   # bbr_profile、brutal_debug、disable_chrome_parrot；realm_server_url 有值时经 Hysteria Realm 连接，
                                   # 不输出 server、server_port、server_ports，另有 realm_token、realm_realm_id、realm_stun_servers（list）、
                                   # realm_ip_version、realm_port_mapping_enabled/timeout/lifetime、realm_http_client（http_client 配置段）；
                                   # snell：version（必填，4 或 6）、psk、userkey、reuse。v4 使用 obfs_mode（none、http 或 tls）和 obfs_host，v6 使用 mode。
                                   # socks：version（字符串 4、4a、5）、username、password（仅 5）、udp_over_tcp、udp_over_tcp_version。
                                   # http：username、password、path、headers、version、disable_version_fallback、TLS 以及对应版本的传输字段。
                                   # vmess：uuid、security、alter_id、global_padding、authenticated_length、packet_encoding。
                                   # vless：uuid、flow、packet_encoding。省略编码时使用 xudp，disabled 生成显式空字符串。
                                   # shadowsocks：plugin、plugin_opts、udp_over_tcp、udp_over_tcp_version（1 或 2，默认 2）；shadowsocks、trojan、anytls 的 password 必填；
                                   # hysteria2 另有 server_ports、hop_interval（设置后不输出 server_port）；
                                   # tuic：uuid、password、congestion_control、udp_relay_mode、udp_over_stream、
                                   # zero_rtt_handshake、heartbeat。启用 udp_over_stream 时省略 udp_relay_mode。
                                   # hysteria、hysteria2、tuic 另有 QUIC 字段（弹窗的「QUIC」页）：initial_packet_size、
                                   # disable_path_mtu_discovery、idle_timeout、keep_alive_period、stream_receive_window、
                                   # connection_receive_window、max_concurrent_streams（窗口写 6MB 或 64 MB 这样的大小，纯数字按字节数输出）；
                                   # anytls：password（必填）、idle_session_check_interval、idle_session_timeout、min_idle_session、
                                   # client_metadata；naive：username、password、insecure_concurrency、extra_headers（同 transport_headers 的 list）、
                                   # stream_receive_window、udp_over_tcp、udp_over_tcp_version、quic，开启 quic 后另有 quic_congestion_control、
                                   # quic_session_receive_window（两个窗口写 6MB 这样的大小，纯数字按字节数输出）；
                                   # ssh：user、password、private_key（PEM 文本，按行输出为数组）、private_key_path、
                                   # private_key_passphrase、host_key、host_key_algorithms、client_version、cipher、mac、
                                   # kex_algorithm（后五项除 client_version 外都是 list）；
                                   # shadowsocks、vmess、vless、trojan、hysteria2、hysteria、tuic、snell、socks 另有 network；
                                   # shadowsocks、vmess、vless、trojan 另有多路复用：multiplex_enabled/protocol/
                                   # max_connections/min_streams/max_streams/padding、multiplex_brutal_enabled/up_mbps/down_mbps
                                   # （max_streams 与另两个上限互斥，弹窗里填了最大连接数或最小流数就不显示最大流数）；
                                   # 节点的拨号字段只写在 dial_fields 里：这个 JSON 对象（任意 sing-box 拨号字段，
                                   # 出站和 DNS 服务器按 tag 引用，如前置节点 detour）原样合并进节点；
                                   # 不是 JSON 对象时跳过并警告。
                                   # 生成器只读节点编辑弹窗里有的字段，两边保持一致；弹窗里没有的 sing-box 字段不支持。

config outbound 'proxy'            # 策略组也是 outbound
    option tag 'Proxy'
    option type 'selector'         # selector | urltest
    list   outbounds 'hk'          # 引用整个组，保留选择或测速行为
    list   outbounds 'direct'
    option default ''              # sing-box：selector 的默认出站，必须是成员，否则忽略并警告；留空用第一个成员
    option interrupt_exist_connections '0'  # sing-box：当前出站改变时中断现有连接（两种组都可用）

config outbound 'final'            # 规则都没命中的流量走这个组（route.final），同 Surge 的 FINAL
    option tag 'Final'
    option type 'selector'
    list   outbounds 'proxy'
    list   outbounds 'direct'

config outbound 'global'           # 全局模式使用的组
    option tag 'Global'
    option type 'selector'
    option hidden '1'              # 内置 Global 在全局模式下显示

config outbound 'hk'               # 示例：在列出的节点中自动测速
    option tag '香港'
    option type 'urltest'
    list   outbounds 'hk01'
    list   outbounds 'hk02'
    list include_other_group 'airport_a'  # 复用机场 A 的成员
    option policy_regex_filter 'hong kong|hk'
    option url 'https://www.gstatic.com/generate_204'
    option interval '3m'
    option tolerance '50'          # 毫秒，填 0 时也使用默认值 50
    option idle_timeout '30m'      # 闲置超过这个时间后暂停测速

config route_rule                  # → route.rules[]，按顺序生成
    option builtin 'sniff'
    option action 'sniff'          # 嗅探协议和域名

config route_rule
    option builtin 'hijack_dns'
    list   protocol 'dns'
    option action 'hijack-dns'     # DNS 交给 sing-box 的 DNS 模块

config route_rule
    option builtin 'mode_direct'
    option clash_mode 'Direct'
    option outbound 'direct'

config route_rule
    option builtin 'mode_global'
    option clash_mode 'Global'
    option outbound 'global'

config route_rule                  # 用 FakeIP 还原的域名判断，命中后直连
    list   rule_set 'cn_site'
    option outbound 'direct'

config route_rule                  # 匹配已经知道的国内真实 IP
    list   rule_set 'cn_ip'
    option outbound 'direct'

# config route_rule                # 逻辑规则：and / or 组合子规则，动作用这一条的
#     option type 'logical'
#     option mode 'and'
#     option id 'a1b2c3d4'         # Hako：子规则用它指向这条规则，不生成
#     option outbound 'proxy'
#
# config route_subrule             # → 所属逻辑规则的 rules[]，按顺序生成
#     option rule 'a1b2c3d4'       # Hako：所属逻辑规则的 id
#     list   source_ip_cidr '192.168.1.50/32'
#
# config route_subrule
#     option rule 'a1b2c3d4'
#     option json '{"type":"logical","mode":"or","rules":[{"port":[80]},{"port":[443]}]}'
#     option invert '1'
```

规则：
- UCI 的 section 名在整个文件内必须唯一（不分类型）。
- `tag` 在所有 outbound 之间必须唯一，不能使用 `GLOBAL`（clash API 自动生成的组名）。
- `enabled '0'` 可以停用某个 outbound、入站、规则集或规则（sing-box 没有这个字段，沿用 UCI 惯例）。
- 删除 `Global` 组或模式规则后，对应的出站模式会消失或失效；界面给出提示，但不阻止。

**暂未纳入**：局域网设备的访问控制。

### 3.3 生成规则（`generate.uc`）

| 部分 | 生成内容 |
| --- | --- |
| 日志 | `config log 'log'` |
| 出站 | 每个启用的策略组按 3.1.1 合并成员，只向 sing-box 输出原生字段。 |
| 入站 | 启用的 `config inbound`：`tun`，或 `tproxy` 加 `direct`（DNS）；另有可单独启用的 `mixed`（代理端口，`username` / `password` 生成为 `users`）；启用 TProxy 时 `route.default_mark` 取 `firewall.output_mark`。都关闭时不生成入站，sing-box 只提供出站模式和组切换 |
| 路由规则 | `config route_rule` 按顺序生成；默认动作 `route` 必须有有效的 `outbound`，否则跳过并警告；逻辑规则写作 `type 'logical'`、`mode`（and / or）和一个 `id`；它的子规则是单独的 `config route_subrule`，用 `option rule '<id>'` 指向它，按配置里的顺序生成为 `rules`；子规则只有匹配条件（字段同标准规则，外加 `invert`），或者用 `json` 原样写一条（多个条件、嵌套 logical）；没有条件的子规则跳过并警告，没有子规则的逻辑规则也跳过并警告；`hidden` 只用于界面，不生成；`final` 取 `route.final` 指向的节点或组 |
| 内置路由规则 | 模板通过 `builtin` 标记内置规则，标记不会输出到 sing-box。旧配置按匿名节的完整内容匹配，每条默认规则最多识别一次。内置表格前四行依次为 `sniff`、`hijack-dns`、`clash_mode Direct` 和 `clash_mode Global`。表格只读，依次展示匹配条件、参数、动作、出站和注释，不提供操作列。匹配条件保留实际模式名 `Direct` 和 `Global`，规则页的内置直连出站显示为 `DIRECT`，策略组和自定义出站保留原标签。其余规则保留相对顺序。模板将 `geosite-cn` 和 `geoip-cn` 两条直连规则预置到自定义列表，旧配置的 `cn_site`、`cn_ip`、`private`、`reject_dot` 和 `reject_quic` 标记不再用于内置分类。拖动只交换自定义规则的位置。新规则默认排在模式规则之后、尚未改动的国内直连规则之前。「恢复默认规则」要求二次确认，按软件包的模板替换当前配置的所有路由规则和子规则，包括自定义及停用的规则。缺少引用的出站或规则集时禁止恢复。 |
| 路由动作 | 普通和逻辑规则在 `route_rule` 段保存动作。`route` 为省略 `action` 时的默认动作。`route`、`bypass` 和 `route-options` 共用目标覆盖、网络策略、UDP 与 TLS 参数。`bypass` 的出站可选。`reject` 的 `method` 可选 `default`、`drop`、`reply`，选 `drop` 时不能填写 `no_drop`。`sniff` 支持探测器列表和超时。`hijack-dns` 没有额外参数。`resolve` 的 `server` 为空时按 DNS 规则解析，填写时按服务器引用生成标签，其余参数复用域名解析器表单。 |
| 规则集 | `config rule_set` → `route.rule_set`，`config http_client` → `http_clients`。生成器按配置顺序输出已启用的 HTTP 客户端。引用不存在时去掉引用并警告。未指定默认客户端时由 sing-box 使用第一项。 |
| sing-box API | 启用的 `config service` → `services`，类型都是 `api`。没有端口的跳过并警告。 |
| clash API | 存在 `config experimental 'clash_api'` 时生成 |
| DNS | `config dns_rule` 的顺序就是处理顺序。模板继续支持按字段配置。可视化编辑器将新增或修改的规则写入该段的 `json`，内容为一个原生规则对象，`enabled` 和 `comment` 单独存放。匹配条件 `dns_server_address` 和 `dns_search_domain` 共用键值列表，键使用已启用的 `local` 服务器的标签，值分别为 IP 地址或 CIDR 前缀列表、搜索域列表。`preferred_by` 支持多选已启用的 `local` 服务器。`predefined` 的 `rcode` 和匹配条件 `response_rcode` 共用可输入的响应码列表，接受名称或 0 至 4095 的十进制整数，数字按原生 JSON 数值写入。旧版 `dns.custom_rules` 按原顺序显示在首条启用的 `evaluate` 之前。首次保存列表变更时，这些规则分别转成独立的 `dns_rule`，同时清除旧数组。 |
| 内置 DNS 规则 | 主表只列自定义规则。标题栏的「内置 DNS 规则」打开独立表格，按当前配置的顺序展示内置规则。右侧操作列提供编辑按钮，复用 DNS 规则编辑弹窗。保存只修改当前配置，保留规则位置和 `builtin` 标记，标记不写入 sing-box JSON。未选中规则时，新规则插在第一条内置规则之前，选中时插在该自定义规则之后。拖动只交换自定义规则的位置。确认“恢复默认规则”后，按软件包中的 `hako_template` 替换当前配置中的所有 DNS 规则，包含已停用的规则，并清除旧版 `custom_rules`。默认模板引用的服务器或规则集无效时禁用恢复。其他设置保持不变。 |
| NTP | `config ntp 'ntp'`；默认关闭，路由器时钟不可靠时再开启 |
| 缓存文件 | 存在 `config experimental 'cache_file'` 时生成。默认在 `/etc/hako/cache.db` 中保存出站模式、策略组选择、FakeIP 映射和 DNS 缓存。迁移到版本 6 时为未设置的 `store_dns` 补上默认值，保留显式关闭的设置 |

默认配置（没有节点）生成的结果：`Direct`、只含 `Direct` 的 `Proxy`、含 `Proxy` 和 `Direct` 的 `Final`（`route.final` 指向它）、包含 `Proxy`、`Final` 和 `Direct` 的 `Global`；DNS 分流和路由规则；国内 IP 规则集；显式使用 HTTP/2 的 `HTTP Client`（`route.default_http_client` 留空，使用第一个客户端）；clash API 和缓存文件。接管默认开启（TUN），开启 Hako 后即接管流量；关闭接管时不生成入站。

生成器只在一个地方适配 sing-box 的版本差异。将来 sing-box 改格式时，只需改生成器，用户的 UCI 不受影响。

### 3.3.1 日志

- 插件日志 `/var/log/hako/app.log`、内核日志 `/var/log/hako/core.log` 记录当天的内容；sing-box 的标准输出由 Hako 写入 `core.log`，不使用 `log.output`。
- 每天零点由定时任务（服务运行期间写入 `/etc/crontabs/root`）把前一天的内容追加到 `app-YYYY-MM-DD.log`、`core-YYYY-MM-DD.log` 并清空当前文件；服务启动时也会补做一次。采用“复制后清空”，sing-box 无需重启。
- `logs.auto_clean` 开启时，删除超过 `logs.retention_days` 天的旧日志。
- 日志在内存中，路由器重启后清空。
- 界面只显示当天的日志；之前日期的文件只在后台保留，供命令行查看。界面上的「清空」只清空显示：之后只显示点击后新写入的内容，日志文件不受影响。

### 3.3.2 接管与 DNS

打开接管后：

1. **连接**：
   - **TUN**：`auto_route` + `auto_redirect` 接管局域网设备和路由器自身的流量，规则由 sing-box 设置。保留地址（`route_exclude_address`，默认值与 TProxy 的 `bypass_address` / `bypass_address6` 相同）和国内 IP（`route_exclude_address_set`）由 sing-box 排除在 TUN 路由之外，不进 sing-box。
   - **TProxy**：Hako 用 `firewall.uc` 生成 `inet hako` 表：局域网接口进来的 TCP/UDP 打上 `mark` 交给 TProxy 端口；路由器自身的流量在 output 打标记后经策略路由（`local default dev lo`）回到本机再交给 TProxy；sing-box 自己的连接带 `output_mark`，不被接管；保留地址在 nft 集合中直接绕过。规则集不在防火墙层绕过（sing-box 不管 TProxy 的防火墙，远程规则集也只在 sing-box 的缓存里）：国内 IP 进入 sing-box 后由路由规则直连。DNS：局域网和已开启本机 DNS 接管的 53 端口查询重定向到 `dns-in`，本机绕过名单中的请求除外；路由器自己的查询重定向到回环地址后源地址仍是 WAN 地址，sing-box 监听全部地址、会从该地址应答，与重定向对不上，所以在 postrouting 把它们的源地址改为 `127.0.0.1` / `::1`。fw4 重启不受影响。是否设置、TProxy 和 DNS 端口、sing-box 自己的标记都取自 sing-box 正在运行的配置：新配置没通过检查、继续运行旧配置时，规则与旧配置一致。
   - **随 sing-box 存亡**：procd 运行的是 `run.sh`，它在 sing-box 启动后设置规则，sing-box 一退出（崩溃或停止）立即删除，procd 重启 sing-box 时再设置。sing-box 反复崩溃、procd 放弃重启时，规则已经删除，流量直连，不会断网。
   - **TUN 也一样**：sing-box 正常退出时会自己撤掉 TUN 的规则，但崩溃或被杀时会留下 `inet sing-box` 表和策略路由，让路由器断网。`run.sh` 在 sing-box 启动前和退出后清理这些残留：路由表、优先级和标记取自运行配置的 TUN 入站（没写的用 sing-box 的默认值），逐条删除能对上的规则（规则优先级起的 4 个优先级里带这些标记、查这张表、`goto` 或 `nop` 的；回退优先级里查这张表的；优先级 1 上 `auto_redirect` 为重定向路由加的、查一张随机编号路由表的那条），不按优先级整个清空，别人的规则不受影响。
   - **IPv6 接管**（接管页的 IPv6 开关）：TProxy 通过 `firewall.ipv6` 控制，TUN 通过 IPv6 地址控制。接管设置独立于 `dns.strategy`。TUN 有了 IPv6 地址，sing-box 自己接管 IPv6 路由和 DNS，规则集 `geoip-cn` 的 IPv6 部分随 `route_exclude_address_set` 生效。TProxy：`firewall.uc` 不再生成拒绝 IPv6 的链，改为 `tproxy ip6` 接管，`bypass6` 集合加上规则集的 IPv6 地址（全局模式除外），并设 `ip -6` 策略路由。FakeIP 用 IPv6 地址段 `2001:2::/48`。RealIP 模式下节点需要能访问 IPv6 目标；FakeIP 模式下由节点解析域名，不受影响。
   - **接口**：启动时按 ubus 状态取局域网接口的设备，接口未就绪时用 network 配置中的 `device`；接口 up 时 hotplug 重新设置规则。
   - 接管页的绕过地址由 TUN 或 TProxy 处理。默认路由规则不再强制私有地址直连，仍可在自定义规则中添加 `ip_is_private` 匹配条件。
   - **全局代理模式**：国内 IP 也走代理，TUN 不再排除国内 IP（保留地址仍直连）。出站模式在活动页选择，选中即写入 `main.mode` 并重载 Hako，不用保存并应用（不改 `clash_api.default_mode`：sing-box 把它当作一个独立的模式提供，改掉后「规则判定」会从可选模式中消失）。生成器据此决定是否排除。应用时 sing-box 不重启的，`mode.uc` 经 clash API 设置模式，TProxy 的防火墙规则有变化才重设；TUN 进出全局模式时配置改变，sing-box 重启（现有连接断开）。sing-box 把模式存在缓存文件里，启动时优先用缓存的模式，所以 `run.sh` 在每次启动后也设置一次。可选的模式按配置算：默认模式加上规则里出现的 `clash_mode`，Hako 没运行时也能选。
2. **DNS 与连接分流**。默认模板的 DNS 服务器和路由规则相互独立，软件升级保留已有配置。
   - HTTPS 和 SVCB 类型的 DNS 查询返回 `NOTIMP`，避免使用服务记录中的真实地址提示。普通 A 和 AAAA 查询直接返回 FakeIP，TTL 为 30 秒。PTR、TXT、MX 等其余查询使用第一台服务器 `local`，上游由系统 DNS 配置决定。
   - 连接到 FakeIP 时，sing-box 还原域名。保留嗅探、DNS 劫持和模式切换规则。需要拒绝 QUIC 时，用户可添加匹配 `protocol: quic` 的 `reject` 规则。随后按 `geosite-cn` 匹配域名，按 `geoip-cn` 匹配已有的真实 IP。两者命中均直连，未命中交给 `Final`。
   - 无默认 DNS 预查询或路由解析动作。直连请求和代理节点地址需要解析时由 `route.default_domain_resolver` 指定的 `local` 处理。代理能接收域名时，目标域名可交给代理端解析。没有代理节点时 `Proxy` 初始选择 `Direct`。
   - FakeIP 卡片只配置服务器和地址段。需要真实 IP 的例外可在 FakeIP 规则前添加。旧配置仍支持 `evaluate`、`match_response` 和 `respond`。
3. **路由器自身**。在「设置」页分别控制普通流量和 TCP/UDP 53 端口查询，默认均开启。两项都只作用于本机发起的连接，局域网接管不变。DoH、DoT、DoQ 按普通流量处理。仅启用本机 DNS 接管时，请注意未被接管的本机连接无法直接使用 FakeIP。
   - 用户、用户组、服务三份名单取并集。用户和组按套接字的 UID、GID 匹配，服务按 `services/<服务名>` 的 cgroup v2 匹配。配置了服务时才监听 procd 通知，在服务启动或停止后刷新规则。
   - TUN 使用 `auto_route` 和 `auto_redirect`。Hako 在 sing-box 的 output 链之前给应绕过的本机包设置 TUN 输出标记，绕过用户同时并入 `exclude_uid`，并在回退路由前为这些 UID 添加保护规则。TProxy 在本机输出及 DNS 重定向链中放过名单中的连接。
   - 默认绕过用户 `dnsmasq`，保留系统 DNS 上游配置，避免 `local` 的查询回到 sing-box。换用其他解析器时请相应调整名单。版本 7 的迁移只在首次创建 `router` 配置段时填入默认值，用户清空后不会自动恢复。
4. **停止后**：sing-box 撤掉 TUN、路由规则和 nft 表，Hako 撤掉自己的 nft 表，国内网络立即恢复。

### 3.3.3 升级

`/etc/config/hako` 是配置文件，升级时保留，默认值的改动不会自动出现在老用户的配置里。`main.config_version` 记录配置格式的版本；软件包附带的 uci-defaults 脚本在每次安装或升级时运行 `migrate.uc`，按版本逐级执行迁移步骤（例如补上新增的 section），最后把版本号更新到最新。新安装的配置已是最新版本，不执行任何步骤。改动默认值时，必须同时加一个迁移步骤。基线版本（见 3.1）从版本 1 重新开始，之前的步骤不再保留。

迁移步骤也可以改配置包：版本 2（订阅移到策略页）对每个带 `profile.url` 的配置包，新建一个 `config subscription`（section 名 `sub_` 加配置标识，`tag` 取配置名），把 `url`、`update_interval`、`user_agent`、`last_update`、`last_error` 从 `profile` 段移过去，并把下载的内容从 `/etc/hako/subscriptions/<标识>.json` 移到 `/etc/hako/subscriptions/<标识>/sub_<标识>.json`。订阅的节点从此带前缀（订阅名），所以配置里按原名引用订阅节点的地方（策略组的 `outbounds`、`default`，路由规则的 `outbound`，`route.final`，DNS 服务器的 `detour`；配置自己的出站同名时不算）一并改成带前缀的名字。

### 3.3.4 订阅更新

更换订阅地址或 User-Agent 时，保存前重新下载。定时更新与手动更新使用相同的下载与校验逻辑。订阅缓存按配置和策略组的稳定标识保存到 `/etc/hako/subscriptions/<配置标识>/<策略组标识>.json`。

- 保存和更新先检查节点重名、引用循环、正则及空组，已安装内核时再运行 `sing-box check`。检查失败保留原配置和缓存。
- 更新内容变化后才替换缓存并重载运行中的当前配置。
- **定时**：服务运行期间，`/etc/crontabs/root` 里带 `#hako` 标记的一行每小时（第 30 分）执行 `subscription.sh due`，与日志轮转一起随服务启停写入、删除；所以 **Hako 停止时订阅不会自动更新**。`due` 遍历所有配置包里的订阅，不论配置是否在使用；距 `last_update` 达到 `update_interval`（留 5 分钟余量，避免每小时的检查刚好差几秒）或从未更新过的才下载。
- 同一时间只有一次更新（`flock`）；页面上手动更新时如果正有更新在进行，提示稍后再试。输出同时写进插件日志 `app.log`。下载失败不影响正在运行的服务。

### 3.4 组件

```
React 全屏界面（通过 LuCI 登录，经 /ubus 读写 UCI）
   │ ubus / rpcd
   ▼
rpcd ucode 插件（luci.hako）：状态、内核安装、可选的出站模式、组的当前节点和延迟（经 clash API）；配置的列表、新建（复制模板）、查看（生成的 JSON）、删除、切换；策略组保存、删除和订阅更新。
   │
   ▼
/etc/init.d/hako（procd）
   ├─ generate.uc（设备设置 + 当前配置包，HAKO_PROFILE 可指定别的配置）→ /var/run/hako/config.json
   ├─ sing-box check
   ├─ mode.uc（重载时 sing-box 不重启）← 经 clash API 设置出站模式
   └─ run.sh → sing-box run           ← TUN 接管的规则由 sing-box 设置
        ├─ firewall.uc（运行的配置有 TProxy 入站时）→ nft -f -   ← 独立的 inet hako 表与策略路由，随 sing-box 退出而删除
        └─ mode.uc                     ← sing-box 启动后设置出站模式
```

参考：ImmortalWrt 的 homeproxy 同样用 UCI 加 ucode 生成 sing-box 配置（GPL-2.0），只参考其结构，不复用代码。

### 3.5 目录

```
hako/
├── hako/
│   ├── Makefile
│   └── files/
│       ├── hako.conf           # /etc/config/hako 默认值（设备设置）
│       ├── template/hako_template     # 新建配置的模板，复制为 /etc/config/hako_<标识>
│       ├── hako.init
│       ├── hako.hotplug        # 接口 up 时刷新 TProxy 规则
│       ├── hako.uci-defaults     # 升级时运行 migrate.uc；首次安装时由模板创建 hako_default
│       ├── run.sh              # procd 运行它，它运行 sing-box 并管理 TProxy 规则
│       ├── common.sh
│       ├── core-install.sh
│       ├── subscription.sh     # 下载、检查并替换订阅的内容（subscriptions/<配置标识>/<策略组标识>.json）；cron 每小时执行 due
│       ├── rule-set/           # geosite-cn.srs 和 geoip-cn.srs 随包提供，CI 分别刷新
│       └── ucode/              # generate.uc、firewall.uc、migrate.uc、mode.uc、inspect.uc；
│                               # clash.uc、config.uc、profile.uc 为共享模块，装到 /usr/share/ucode/hako/
├── luci-app-hako/
│   ├── Makefile
│   ├── htdocs/…/view/hako/app.js   # 接收 LuCI 登录会话并跳转至 /hako/
│   ├── root/www/hako/             # 前端构建产物
│   ├── root/usr/share/luci/       # 服务菜单入口
│   ├── root/usr/share/rpcd/       # ACL、ucode 插件
│   └── po/                        # 入口翻译
├── web/                           # React 界面和 ubus 客户端
├── docs/
└── .github/workflows/
```

### 3.6 界面

| 页面 | 内容 |
| --- | --- |
| 活动 | 查看状态、网络、延迟、速度、活动连接和最近事件，切换出站模式、启停和重载服务 |
| 接管 | 设置 TUN、TProxy、绕过地址和系统代理。服务运行时接管流量，DNS 和 FakeIP 在内核设置中管理 |
| 策略 | 节点和策略组，见下方「策略页」 |
| 规则 | 规则、规则集和设置使用独立标签。规则列表支持启停、搜索和拖动排序。新增时选择普通规则或逻辑规则，双击行编辑。两类规则共用匹配条件、反向匹配、注释和动作表单。规则表格分列显示动作和目标。选择 `action` 后展示对应的参数，保存时清除不再适用的字段。普通规则每个字段一行，同一字段的多个值在行内编辑，清空条件表示全部匹配。保存时各字段写入同一个 `route_rule`，由 sing-box 按原生规则匹配。逻辑规则用 `and` 或 `or` 组合独立子规则，允许重复字段和子规则反向匹配。路由与 DNS 共用子规则编辑器，普通子规则支持多个条件，逻辑子规则可继续添加普通或逻辑子规则。各层可独立反向匹配，只有最外层设置动作。逐层点击「完成」更新草稿，点击最外层的「保存」才写入配置。匹配来源地址随 `rule_set` 条件保存，注释只保存在 Hako 中。DNS 和路由共用接口地址条件，`interface_address` 按接口名分组，`default_interface_address` 直接填写地址列表。两者均可混合填写 IPv4、IPv6 和 CIDR 前缀。路由和 DNS 共用进程、用户、网关 MAC 及 DNS 服务器地址和搜索域条件。两个 DNS 映射按已启用的 `local` 标签分组。路由的 `client` 每行一个客户端名称，`network` 可选 `tcp`、`udp` 和 `icmp`，DNS 的 `network` 仅支持 `tcp` 和 `udp`。主表只显示自定义路由规则。点击「内置路由规则」查看四条固定规则。规则集支持远程、本地和内联三种类型。远程和本地的 `format` 默认自动识别，也可选择 `binary` 或 `source`。远程提供 `url`、可选的 `initial_path`、`http_client` 和 `update_interval`（以小时为单位，默认 24，支持小数）。本地提供 `path`。内联在 `type` 和 `tag` 下方展示无头规则表格，可增加、编辑和删除普通规则与逻辑规则。每条普通规则支持多条件，逻辑规则可嵌套 AND / OR，各层均可设置 `invert`。可编辑条件为域名四项、来源和目标 IP 地址段、端口及范围、网络、DNS 查询类型、进程三项与默认接口地址。不提供动作或出站，不引用其他规则集。只有保存规则集时才把完整数组写入 `rules`。DNS 规则和接管页的绕过规则集也引用这里的规则集。设置：按 sing-box 文档顺序列出路由器用得上的 `route` 字段：默认出站 `final`（默认选中 `Final`，选择「第一个出站」时留空）、进程查找 `find_process` 和邻居解析 `find_neighbor`（均默认关闭）、DHCP 租约文件 `dhcp_lease_files`、默认 HTTP 客户端 `default_http_client`（留空时 sing-box 用第一个 HTTP 客户端，空选项据此显示「第一个 HTTP 客户端」；一个都没定义时显示「未定义 HTTP 客户端」，使用远程规则集时需要配置 HTTP 客户端；远程规则集的 `http_client` 和 Hysteria2 realm 的「HTTP 客户端」留空则跟随这里，空选项显示「默认 HTTP 客户端」）、默认域名解析服务器 `default_domain_resolver`（默认 `local`，可选已启用且无绕行的非 FakeIP 服务器）。「配置…」复用拨号字段中 `domain_resolver` 的 `strategy`、`timeout`、`disable_cache`、`disable_optimistic_cache`、`rewrite_ttl` 和 `client_subnet`。仅选择服务器时输出标签，有附加参数时输出包含 `server` 的对象；不列出 `auto_detect_interface`（生成器总是开启）、`default_interface`、多网卡策略（`default_network_strategy`、`default_network_type`、`default_fallback_network_type`、`default_fallback_delay`），以及 Hako 在 TProxy 时自动设置的 `default_mark`（取防火墙的 `output_mark`） |
| 设备 | 访问控制模式与设备列表 |
| 内核设置 | 二级标签依次为：日志（禁用、级别、时间戳；禁用时隐藏后两项并保留其值）、DNS（基础设置包括 `final`、`strategy`、`optimistic`、`timeout`、`reverse_mapping`、`client_subnet`。开启 `optimistic` 时显示 `optimistic.timeout`，默认 `3d`，关闭后显示 `disable_cache`、`disable_expire`、`cache_capacity`。DNS 服务器列表（本地 DNS 可编辑 `type`、`tag`、`prefer_go`、`neighbor_domain` 和拨号字段。UDP、TCP 使用相同的表单，提供 `type`、`tag`、`server`、`server_port` 和拨号字段。TLS 和 QUIC 额外提供 TLS 弹窗，默认端口为 `853`。HTTPS 和 HTTP/3 共用 TLS 和拨号字段弹窗，默认端口为 `443`，默认路径为 `/dns-query`，`headers` 与 HTTP 客户端共用输入和校验方式。FakeIP 单独管理）、DNS 规则（自定义规则与内置规则分表展示，自定义列表支持普通规则、逻辑规则、搜索、启停、复制、删除和拖动排序，与路由复用匹配条件编辑器））、NTP（`enabled`、`server`、`server_port`、`interval`，下方「拨号字段」的「配置…」按钮打开通用表单）、HTTP 客户端（顶层 `http_clients` 的列表。只剩一个时禁止删除。基本页设置标签、HTTP 版本、版本回退和请求头。HTTP/2 显示 HTTP/2 字段，HTTP/3 显示 QUIC 字段和共用的 HTTP/2 字段。TLS 和拨号字段页使用通用字段表单。拨号字段中的出站 `detour` 和 DNS 服务器 `domain_resolver` 按标签选择，设置出站后其他拨号字段仍可编辑。客户端供规则页的默认 HTTP 客户端、规则集的下载方式和 Hysteria2 realm 选用）、sing-box API（使用单页表单，直接编辑当前配置中的第一个服务。未配置时默认关闭，预填监听地址 `127.0.0.1:9091`。面板放在 API 基本设置下方，和监听设置一起保存，高级监听设置默认折叠。生成器仍按顺序输出所有已启用且配置了端口的服务）、实验性（再分两个子标签：Clash API（监听地址、密钥、外部面板及其下载地址和下载出站、允许的来源、允许私有网络访问；默认出站模式不在界面上提供）、缓存文件（启用、路径、缓存 ID、保存 FakeIP、保存 DNS 缓存）；都写在 `hako` 里）。只用于生成配置；配置来源为原生 JSON 时不生效 |
| 配置文件 | 一张表列出全部配置：配置名（点击查看）、使用中标签；操作列只有「使用」（使用中的不显示）和「更多」菜单：查看、删除（使用中的不显示）。「查看」在弹窗里只读显示生成的 JSON（两个空格缩进）。「新建…」弹窗只填配置名，基于内置模板新建。 |
| 日志 | 日志设置（自动清理、保留天数）；插件日志和内核日志 |
| 设置 | 安装及更新 sing-box、接管已有服务、路由器自身的流量及 DNS 开关、绕过用户和用户组及服务、测速地址和超时 |

#### 策略页

策略页展示本地节点和策略组。策略组菜单可以编辑、复制、删除或测速。配置了订阅的策略组可通过右键菜单的「更新订阅」手动更新。「全部更新」包含隐藏组。

- **策略组**：
  - 列表：名称、类型（手动选择 / 自动测速）、当前出站；可拖动排序。
  - 当前出站是一个按钮，显示当前出站的名称和延迟（参考 Surge）：点击弹出菜单，第一项是「延迟测试」，下面列出全部成员及 sing-box 测得的延迟；手动选择组在菜单里切换，自动测速组只列出。「延迟测试」经 clash API 的 `/group/{name}/delay` 一次并发测完全部成员，测速地址和超时取设置页的测速配置；没有响应的显示「超时」，直到再次测通；延迟按 <300 ms / <800 ms / 更高分绿、橙、红三色；当前出站是组时，沿着它的当前出站找到实际的节点，显示那个节点的延迟。
  - sing-box 未运行时当前出站显示「未运行」；运行中但还没有这个组（新加的组）显示「保存并应用后生效」。
  - 全局代理模式时，全局模式路由规则指向的组（默认隐藏的 Global）显示在列表第一行，只能切换当前出站，不能编辑、删除或拖动；其他模式下不显示。
  - 基本信息按 `type` 切换字段和官方文档链接。两类组都提供 `tag` 和 `interrupt_exist_connections`，新组默认关闭中断现有连接。`selector` 的 `default` 默认为「第一个成员」，指定时必须属于当前组。`urltest` 的 `url` 默认使用 `https://www.gstatic.com/generate_204`，支持 HTTP 和 HTTPS。`interval` 和 `idle_timeout` 按分钟填写，默认分别为 3 和 30，前者不能超过后者。`tolerance` 按毫秒填写，接受 0 到 65535 的整数，默认 50。
  - 弹窗左侧展示基本信息，右侧依次展示「成员」和「订阅」卡片，窄屏下纵向排列。成员卡片可分别排序 `outbounds` 和 `include_other_group`。填写 `policy_path` 后显示更新间隔、节点前缀和 User-Agent。
  - 保存时检查循环引用：列出的组若已直接或经其他组包含本组，列表标红并提示「在策略组中发现了循环引用：<组名>」（参考 Surge），不能保存；判断与生成器的防环一致，默认出站也不列出这样的成员。
- **本地节点**（手动添加的节点）：
  - 节点菜单中的「测试延迟」通过 `/proxies/{name}/delay` 只测当前节点。「测试全部」使用 Global 组。两者共用设置页的测速地址和超时。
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

LuCI「服务 → Hako」打开独立的 React 界面。桌面端使用侧边栏，移动端使用抽屉导航。默认打开活动页，会话过期后通过 LuCI 重新登录并返回原页面。

有单位的输入框在框后显示固定单位，只填整数：测速间隔、闲置超时（分钟），规则集更新间隔（小时），容差（毫秒），日志保留（天）。时长按单位换成 sing-box 的写法保存（填 3 存 `3m`）；UCI 里已有的其他写法（如 `90s`）原样显示和保留。

菜单包含活动、接管、策略、规则、内核设置、配置文件、日志和设置八页。设备页（访问控制）完成后再加入。

## 4. 环境要求

- OpenWrt 25.12（fw4，apk）
- 依赖：`kmod-tun`、`kmod-nft-queue`（`auto_redirect` 的预匹配用到 nfqueue）、`kmod-nft-tproxy`（TProxy）、`kmod-nft-socket` 和 `ucode-mod-uloop`（服务绕过）、`kmod-inet-diag`、`ca-bundle`、`ip-full`、`ucode-mod-socket`（经 clash API 设置出站模式，界面也用）
- sing-box ≥ 1.15.0-beta.3。内核单独安装。系统里已有符合版本的 `/usr/bin/sing-box`（官方包或固件自带）时直接使用，不需要另装；否则由用户在「设置」页从 GitHub 安装与 CI 一致的推荐版本，或上传官方发布页的 `sing-box_*_openwrt_<架构>.apk`。官方构建安装后约占 90 MB 存储。
- sing-box 包自带的服务（`/etc/init.d/sing-box`）：Hako 自己运行 sing-box。自带服务只是装着、不运行时（未运行，且没有同时开启开机自启和 `sing-box.main.enabled`），Hako 直接使用；自带服务正在运行或会开机运行时，Hako 不启动，活动页提示冲突并提供「由 Hako 接管」，点击后才停止并禁用自带服务、启用并启动 Hako。从 Hako 安装内核属于手动操作，新装包的自带服务会直接禁用。卸载 Hako 后不会自动恢复。

## 5. 项目信息

- 名称：`hako`
- License：GPL-3.0
