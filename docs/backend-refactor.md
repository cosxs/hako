# Hako Go 后端重构方案（已暂停）

> **跨平台备选方案，已暂停。** 仅完成独立通信原型验证，未启动 Go 后端开发。下文的 `hako-next`、存储版本 12 和迁移步骤仅属于本备选方案。OpenWrt 已选用 [ucode 常驻管理服务](openwrt-backend.md)，按全新安装设计。现有安装和运行行为见 [README](../README.md) 与[实现进度](../IMPLEMENTATION.md)。

重构要解决两件事。用户保存一项修改后能继续编辑，后台负责让最新配置生效。未来开发独立客户端时，配置编辑、引用检查和策略组计算只需维护一份。

采用 **Go 常驻服务 + ubusio 直连 ubus**。保留 React、LuCI 登录、rpcd 会话与访问控制、procd 和独立的官方 sing-box。最终移除 Hako 自有的 ucode 业务代码、rpcd 插件、UCI 配置和 cron 条目。系统网络与防火墙仍使用 OpenWrt 原有设施。此次不引入数据库、额外 HTTP 端口、TOML 语法或移动端工程。

[第一阶段](#第一阶段的隔离边界) · [目录结构](#2-目标仓库结构) · [配置存储](#3-存储版本-12) · [生成规则](#4-生成运行配置) · [异步应用](#5-保存与异步应用) · [接口与切换](#6-调度通信与打包) · [实施顺序](#7-实施顺序与验收)

## 1. 进程与权限

```text
浏览器 React → uhttpd /ubus ──→ ubusd ──→ Hako Go 服务
                  │                         │
                  └─ 经 ubus 查询           ├─ 配置读写、订阅调度、异步应用
                     rpcd 的 session.access ├─ OpenWrt 网络与防火墙
                                            └─ 管理独立的 sing-box 进程

procd → 监管 Hako Go 服务
```

- Go 通过 [ubusio v0.3.0](https://github.com/ddffcczz/ubusio/tree/v0.3.0) 在系统 Unix socket 上注册对象。使用 Go 1.26 或更高版本，`CGO_ENABLED=0`。无需为每个请求启动 CLI。
- LuCI 仍负责登录，浏览器沿用 [web/src/lib/ubus.ts](../web/src/lib/ubus.ts)。保留 rpcd 的会话及 ACL 功能。访问本机 ubus 的权限与浏览器会话授权分别检查。
- 最终由 procd 监管 `/usr/bin/hako`，Hako 负责启动、等待和回收自己创建的 sing-box 子进程。Web「关闭代理」只停代理并清理接管规则，管理服务继续可用。停止整个 Hako 服务时同时停止其子进程和后台任务。
- 继续检测系统 sing-box 服务冲突，只在用户明确接管时处理该服务。启动时检查上次异常退出的残留进程和规则，按归属清理，避免按进程名批量终止。内核连续启动失败时限制重试，管理界面保留可用。
- ubus 断开时退避重连，恢复对象和按路径建立的订阅。重连后重新读取接口、服务和防火墙状态，补偿断线期间丢失的事件。结果不明的写请求先查询版本，禁止盲目重放。

### 第一阶段的隔离边界

测试对象固定为 `luci.hako.next`。建议将测试二进制和 procd 服务都命名为 `hako-next`，便于单独部署和撤销。

| 项目 | 现有 Hako | 第一阶段 Go 服务 |
| --- | --- | --- |
| 服务入口 | `/etc/init.d/hako` | `/etc/init.d/hako-next` |
| 实现 | rpcd 加载 `luci.hako` ucode 插件 | procd 启动 `/usr/bin/hako-next` |
| ubus 对象 | `luci.hako` | `luci.hako.next` |
| 接口 | 现有 33 个方法 | 先提供只读 `status`，报告管理进程版本、PID、运行时长和连接状态 |
| 权限 | 保留现有 ACL | 独立测试 ACL，仅允许读取测试状态 |
| 数据 | 当前 UCI、JSON、缓存及日志 | 第一阶段无需业务数据，后续对照使用独立目录和配置副本 |
| 控制权 | 独占 sing-box、接管规则、订阅和定时任务 | 不操作内核、路由、DNS、防火墙或订阅 |

第一阶段不改前端调用对象，不替换旧包，不写入 `/etc/hako`、`/etc/config/hako` 或 `/var/run/hako`。测试服务的健康状态只描述自身。可独立启停、卸载，清理范围仅限新服务的进程、启动项、授权和文件。

**验收清单**

- [ ] 静态构建成功，核对二进制架构、Go 模块版本和 CGO 设置。
- [ ] procd 可启动、停止和重启新服务。异常退出后按策略恢复，正常停止后对象消失。
- [ ] 总线晚于进程启动时能建立连接。在私有测试总线上验证断线重连、重复注册保护和服务重建后的重新订阅，不重启系统 ubusd。
- [ ] 通过原生 ubus 和浏览器 `/ubus` 验证授权读取，确认匿名及未授权调用被拒绝。
- [ ] 记录空闲、低频轮询与并发下的 RSS 和延迟。部署前后核对原 Hako 接口、服务 PID、运行就绪状态、配置和防火墙文件校验值。
- [ ] 验证独立撤销测试部署，确保原界面和代理全程可用。

## 2. 目标仓库结构

一个 Go Module。第一阶段只建立入口、服务生命周期、ubus 接口及配套测试，其余目录随实际功能增加。

```text
backend/
├── go.mod
├── go.sum
├── cmd/hako/main.go             进程入口、信号处理、依赖组装
├── core/
│   ├── config/                  原生文档、元数据、身份、编辑、引用、校验、合并
│   ├── profile/                 本地与远程配置、复制和身份隔离
│   ├── policy/                  成员展开、筛选、去重、循环检查
│   └── subscription/            订阅解析、前缀和节点引用重写
└── internal/
    ├── app/                     配置快照、写入、应用队列、调度、状态
    ├── store/                   文件持久化、事务恢复、版本迁移
    ├── singbox/                 CLI、进程、健康检查、Clash API、sing-box API
    └── openwrt/
        ├── rpc/                 ubusio 注册、参数与响应转换
        ├── network/             netifd、系统 UCI、用户、服务和事件
        ├── firewall/            nftables、策略路由、接管与清理
        └── installer/           APK 下载、上传和版本检查
hako/                            OpenWrt 后端软件包、procd 入口、模板与规则集
luci-app-hako/                   LuCI 菜单、登录入口、ACL 和前端打包
web/                             React 界面
tests/                           迁移、行为对照和路由器集成测试
```

`cmd/hako` 组装应用。RPC 处理器只负责协议转换，调用 `app` 处理业务。`app` 协调存储、公共逻辑和运行环境。Go 单元测试与被测包放在一起。

`core` 的输入是原生文档、扩展信息、已取得的订阅内容和设备参数，输出为候选配置和可定位的诊断信息。它不直接访问文件、网络、ubus、UCI 或子进程，也不依赖 sing-box 内部 Go 类型。未来客户端可以复用这一层，自行提供存储、后台调度和 VPN 接管能力。

### 现有代码的迁移归属

| 现有实现 | 目标职责 |
| --- | --- |
| [native.uc](../hako/files/ucode/native.uc)、[editor.uc](../hako/files/ucode/editor.uc) | `core/config` 管理编辑语义与身份，`store` 负责落盘 |
| [generate.uc](../hako/files/ucode/generate.uc)、`profile.uc` | `core` 计算用户配置、订阅及策略组，OpenWrt 适配层补充本机参数 |
| [manage.uc](../hako/files/ucode/manage.uc)、`ready.uc` | `app` 分开处理保存、应用和恢复，`store` 负责事务 |
| `due.uc`、`subscription.sh`、Hako 的 cron 条目 | `app` 调度下载与日志轮转，`core/subscription` 解析内容 |
| `config.uc`、`firewall.uc`、`inspect.uc`、`hako.hotplug` | `openwrt/network` 和 `openwrt/firewall`。确认事件覆盖后移除旧入口 |
| `run.sh`、`common.sh`、`clash.uc`、`mode.uc`、`tailscale.uc` | `singbox` 和平台适配层接管进程、API 与清理 |
| `core-install.sh`、[hako.init](../hako/files/hako.init) | 安装逻辑迁入 `installer`，启动脚本只做 procd 集成 |
| [luci.hako](../luci-app-hako/root/usr/share/rpcd/ucode/luci.hako) | Go 直接注册正式对象，切换后撤下旧业务插件 |
| `legacy.uc`、`migrate.uc`、`native-migrate.uc` | 完成旧数据转换和回退验证后退出运行路径 |

## 3. 存储版本 12

### 3.1 文件归属

```text
/etc/hako/
├── settings.json                       应用设置、期望启停、当前选择
├── sing-box.json                       设备级原生配置
├── device.metadata.json                入站等设备条目的身份及扩展
├── profiles/<profile-id>/
│   ├── config.json                     用户的 sing-box 原生文档
│   ├── metadata.json                   配置名称、来源、条目身份和扩展
│   ├── state.json                      远程配置与订阅上次成功更新时间
│   └── subscriptions/<group-id>.json   对应策略组的有效缓存
├── tailscale/<profile-id>/<endpoint-id>/  默认身份目录
├── recovery/                           最近一次成功运行的恢复快照
│   ├── manifest.json
│   └── config.json
└── cache.db                            sing-box 默认缓存

/var/run/hako/
├── config.json                         当前运行副本
├── firewall.nft                        已应用的防火墙规则
└── staging/                            临时下载与候选文件

/var/log/hako/
├── app.log
└── core.log
```

配置 ID 使用稳定的目录名，显示名称存在元数据里。配置列表扫描目录获得，不再维护另一份索引。没有订阅或更新历史时可省略相应目录和状态文件。防抖计时器、任务进度、重试次数、短期测速和健康状态留在内存。

### 3.2 从 UCI 迁移

| 版本 11 数据 | 版本 12 位置 |
| --- | --- |
| `main`、`logs`、`latency`、`router` | `settings.json` |
| `profile_<id>` 的名称、类型、URL、更新间隔 | `profiles/<id>/metadata.json` |
| `owner=@device` 的扩展记录 | `device.metadata.json` |
| 其他 `extension` 的 ID、启停、内置身份、成员及订阅 | 对应配置的 `metadata.json` |
| `last_update` | 对应配置的 `state.json`，按来源区分 |
| `profiles/<id>.json`、`subscriptions/<id>/<group-id>.json` | 移入各自的配置目录，保留 ID 和内容 |
| 本机原生配置、Tailscale 身份及内核缓存 | 保留原路径和已有数据 |

以下为全新安装的应用设置示意。升级时继承现有值。

```json
{
  "config_version": 12,
  "enabled": false,
  "profile": "default",
  "mode": "Rule",
  "logs": { "auto_clean": true, "retention_days": 7 },
  "latency": {},
  "router": {
    "proxy": true,
    "dns": true,
    "bypass_user": ["dnsmasq"],
    "bypass_group": [],
    "bypass_service": []
  }
}
```

`enabled` 表示是否希望运行代理，`profile` 表示用户选中的配置。若切换尚未成功，状态接口另外报告实际运行的配置。OpenWrt 专用参数集中在 `router`，其他平台可以省略。

### 3.3 原生文档与扩展

沿用 [设备模板](../hako/files/template/sing-box.json) 和 [默认配置模板](../hako/files/template/default.json)。原生文档只包含 sing-box 字段。Hako 扩展采用强类型结构，原生文档按需读取字段，保留未编辑的未知字段、嵌套对象、数字精度、数组顺序和单值形式。区分缺失、`false`、`0` 和空列表。

下面是本地配置的元数据节选。订阅地址为示例，不加入默认模板。

```json
{
  "name": "默认配置",
  "type": "local",
  "outbounds": {
    "group_a": {
      "tag": "香港",
      "hidden": true,
      "members": {
        "include_other_group": [],
        "include_all_proxies": false,
        "policy_regex_filter": "香港|HK"
      },
      "subscription": {
        "enabled": true,
        "policy_path": "https://example.com/sub.json",
        "update_interval": "24h",
        "external_policy_name_prefix": "",
        "user_agent": ""
      }
    }
  },
  "endpoints": {
    "endpoint_a": { "tag": "Home Network", "enabled": false }
  }
}
```

- 保留策略组已有的 8 个参数名。组自身的 `enabled` 与 `subscription.enabled` 分别控制组和订阅。UCI 的 `subscription_enabled` 转为嵌套开关，旧记录按现有兼容规则解释。
- 设备扩展沿用相同约定，例如 `inbounds.tun` 记录 `tag` 和内置身份。DNS 服务器、规则、规则集和 HTTP 客户端按各自集合保存需要的扩展。
- 表单操作用 `kind + id` 定位，原生引用使用 `tag`。改名同步更新引用，保留订阅缓存及 Tailscale 身份。无标签规则用内容指纹和重复序号辅助关联。直接编辑 JSON 时只接受可唯一识别的改名，禁止按数组位置猜测。
- 远程配置的元数据保存 `type=remote`、`url` 和 `update_interval`，原文只读。复制为本地配置时沿用已有复制规则，为默认 Tailscale 目录分配新路径，保留明确指定的自定义路径。
- 保留原生 JSON 导出和运行配置查看。跨设备迁移所需的用户数据是 `config.json` 与 `metadata.json`。本机接口、路径和凭据须单独核对，默认排除运行状态、订阅缓存和 Tailscale 身份目录。配置、订阅地址、密钥和恢复快照按敏感数据管理，日志及错误消息不输出原始凭据。

## 4. 生成运行配置

编辑器读取已保存的文档，运行配置查看器读取实际生效的副本。生成过程在独立快照上进行，不回写用户原文。

| 输入 | 合并规则 |
| --- | --- |
| 用户 `config.json` | 保留 DNS、NTP、HTTP 客户端、路由、规则集及其他未接管字段 |
| 设备 `sing-box.json` | 本机日志优先，全部入站由设备提供。Clash API 和缓存由本机决定，本机未配置时不沿用用户文档中的同名块 |
| `services` | 保留用户的非 API 服务，用本机有效的 sing-box API 服务替换 API 项 |
| 两份元数据 | 过滤停用项，保留其标签占用关系，识别内置项和策略组扩展 |
| 订阅缓存 | 只引入节点与端点。计算最终标签、内部引用、策略组成员和默认选择，不把展开结果写入原文 |
| OpenWrt 设备状态 | 处理接口、MAC、本机流量和 DNS 开关、绕过用户及服务。按现有条件补充 `dns-in`，生成 nftables 和策略路由计划 |

成员顺序、筛选范围和停用行为沿用[策略组设计](product-plan.md#311-策略组的成员和订阅)。候选项、预览和运行配置共用展开逻辑。迁移时用现有正则样例对照 Go 的匹配结果，遇到不支持的表达式须返回明确错误。

统一检查手动和订阅来源，覆盖停用项、跨配置入站冲突、循环引用和规范化后的身份目录。路由 `preferred_by` 引用端点，DNS `preferred_by` 引用 DNS 服务器。即使新订阅保留同名出站，也不能让原有端点的入站匹配失效。

保持现有默认 DNS 分流、`DIRECT`、`Global`、TUN 绕过范围及 API 监听行为。内置规则集的 `initial_path`、缓存和身份目录由平台解析。覆盖和路径替换都只作用于运行副本。

## 5. 保存与异步应用

当前 [manage.uc](../hako/files/ucode/manage.uc) 保存前生成并检查配置，重载时 [hako.init](../hako/files/hako.init) 再次生成和检查。[applied](../luci-app-hako/root/usr/share/rpcd/ucode/luci.hako) 每次查询还会重新生成配置，必要时也会重算防火墙规则。[前端保存逻辑](../web/src/hooks/use-save.ts) 等待这一流程结束后才关闭弹窗。

目标行为是**持久化成功就返回，运行就绪才报告已生效**。写入失败时保留当前编辑草稿。应用失败时保留已保存的新配置和上次可用的运行环境。

### 5.1 三个版本标识

| 标识 | 含义 |
| --- | --- |
| `revision` | 编辑快照的版本。提交时与服务端当前版本比较，防止旧表单覆盖其他编辑 |
| `desired_generation` | 当前待运行的目标代次。活动配置、有效订阅或相关设备输入变化时推进 |
| `applied_generation` | 最近确认就绪的运行代次。只有完成检查和应用，或确认运行结果无差异后才推进 |

纯显示信息可以只改变 `revision`。订阅更新时间不应让正在编辑的表单过期。成功更新的订阅内容即使没有改变表单，也可能要求新的运行代次。版本必须能区分服务重启前后的请求，重新启动时需重建并确认运行状态。

### 5.2 同步保存

1. RPC 接收现有 `action`、`name`、`data`，保留 [前端操作格式](../web/src/lib/config.ts) 中的 `revision` 和 `ops`。服务端串行提交配置写入，读取使用不可变快照。
2. 检查版本、只读权限、JSON 结构、字段类型、内置项、标签和本地可判定的引用冲突。更新与本次改名相关的其他文档。遇到冲突返回具体条目和字段，原文件不变。
3. 在持久化文件所在的文件系统内暂存变更。多文件提交使用事务记录，保存旧值和待替换文件，刷盘并逐项原子替换。全部完成后标记事务已提交、发布新快照，再向前端返回成功。禁止把跨文件替换视为天然原子操作。
4. 变更影响运行时则记录最新目标，通知应用任务。写入锁不覆盖远程下载、内核检查和启动等待。用户可继续保存新版本。

例如，以下响应表示第 104 代已保存，第 101 代仍在运行。

```json
{
  "result": true,
  "revision": "b93e02",
  "desired_generation": 104,
  "applied_generation": 101,
  "apply_state": "pending"
}
```

前端收到成功响应后更新本地版本并关闭弹窗，提示「已保存」。下一次编辑必须基于新快照。刷新其他查询不阻塞弹窗关闭。未启动代理时允许保存并显示「服务未启动」，不自动启动内核。

### 5.3 单个后台应用任务

```text
收到变更 → 合并短时间内的多次保存 → 取得最新目标快照
    → 生成候选运行配置和网络规则 → 比较实际差异
    → 执行必要的检查 → 核对目标代次 → 切换 → 确认就绪
                  ↓ 失败                     ↓ 失败
              保持现状                   恢复上次有效版本
```

- **合并。** 初始静默窗口为 500 ms，从第一条待应用变更起最多等 2 秒再开始处理。该上限只约束防抖等待，已有切换仍须串行完成。队列只保留最新目标。
- **检查。** 内核配置变化时运行已安装的 `sing-box check`，防火墙变化时执行 `nft -c`。同一候选只生成、检查一次，直接交付通过检查的副本。仅校验内核或仅校验防火墙均不能替代实际就绪检查。
- **处理过期任务。** 切换前再次核对配置 ID、目标代次和启停意图。已过期则丢弃候选。进入切换后，先完成或恢复当前代次，再处理最新目标。任何旧任务都不能回写新编辑内容，也不能把较新版本误报为已生效。
- **确认。** 检查子进程存活、必需端口就绪、接管规则安装结果和已配置的管理 API。未启用的 API 不作为成功条件。成功后更新恢复快照和生效代次。
- **停用。** 用户明确关闭代理时取消排队的启动任务。若已有切换正在执行，完成必要清理后进入 `stopped`，不得因旧任务重试而重新开启。

例如当前运行第 100 代。用户在 0、150、300、450 ms 分别保存第 101 至 104 代。四次保存都持久化，若无其他任务，第 950 ms 左右开始应用第 104 代。若第 105 代在检查时到达，跳过第 104 代切换。若第 105 代在切换时到达，第 104 代的成功或失败只更新该次尝试的结果，第 105 代继续排队。

### 5.4 根据实际差异决定动作

| 变化 | 处理方式 |
| --- | --- |
| 配置名称、日志保留期、测速设置 | 更新持久化数据和对应的内存设置 |
| 订阅间隔或 URL | 重排调度或异步下载，依据候选内容决定是否应用 |
| 非当前配置 | 保存并校验，不重载当前内核。涉及共用设备配置时仍检查当前运行影响 |
| 模式切换、策略组选择 | 调用 Clash API 并确认结果 |
| Tailscale 认证 | 使用本机 sing-box API，区分请求超时、等待认证和完成 |
| 仅网络规则变化 | 检查并替换规则，失败恢复旧规则 |
| 内核运行配置变化 | 校验后切换内核，按需要同步网络规则 |
| 两者都无变化 | 确认服务健康后跳过重载 |

### 5.5 状态与恢复

`applied` 从内存获取状态。保留 `running`、`current`、`restarting`、`api` 的兼容字段，增补目标与生效代次、实际运行的配置 ID、`apply_state` 和最近一次失败的代次、阶段及脱敏错误。状态读取不重新生成 JSON 或 nft 规则。

| 状态 | 用户看到的含义 |
| --- | --- |
| `stopped` | 服务未启动 |
| `pending` / `checking` | 等待应用 / 正在检查 |
| `applying` / `recovering` | 正在切换 / 正在恢复 |
| `applied` | 当前目标已生效 |
| `failed` | 应用失败，显示仍在运行的版本或已停止的原因 |

[现有前端](../web/src/lib/hako.ts) 每 150 ms 轮询，最长等待约 20 秒。迁移后由全局状态区域在有待处理任务时每 500 ms 查询，完成后恢复常规刷新。失败时可查看错误、继续编辑或手动重试。旧版界面仍依赖同步保存语义，正式切换时需配套发布前端。

- **后台校验失败时**，保持原服务，保留已保存的配置供用户修正。
- **切换失败时**，恢复上次有效内核配置，按当时的设备设置和当前接口重建网络规则，再验证实际状态。恢复成功也要报告新目标失败。
- **异常退出或断电后**，先恢复未完成的写事务。若期望启用，优先检查并启动最新配置，失败则尝试最近一次成功的快照。快照清单记录配置 ID、代次、内核版本和重建网络所需的设备输入。只保留一份已确认版本，在新快照完整提交前不得删除旧版本。
- **没有可用版本时**，停止代理，撤销 Hako 自己的接管规则，保留管理服务并报告故障。不得把恢复普通路由误报为代理正常。

## 6. 调度、通信与打包

### 订阅与系统事件

- Go 调度器承接 [due.uc](../hako/files/ucode/due.uc) 和 [subscription.sh](../hako/files/subscription.sh) 的职责。延续现有自动更新启停语义，间隔为 0 时仅手动更新。相同来源的任务去重，不同来源有限并发。
- 下载写入暂存区。完成时核对配置 ID、组 ID、来源 URL、User-Agent 和启停状态。来源已变化则丢弃迟到的结果。停用订阅保留参数及缓存，重新启用仅复用来源一致的有效缓存。
- 候选订阅与其余配置一起检查。重名、类型变化、引用丢失或校验失败时保留旧缓存和成功时间。活动配置使用同一应用任务处理候选，成功后提交对应缓存与更新时间，避免重复生成和检查。
- 网络接口、fw4 及相关服务事件只触发必要的状态刷新。接管策略依据现有 [firewall.uc](../hako/files/ucode/firewall.uc) 对照验证。保留系统服务绕过、网关和本机 DNS、IPv6 保护及停止清理行为。

### 正式 RPC 合约

以[当前 ACL](../luci-app-hako/root/usr/share/rpcd/acl.d/luci-app-hako.json)为迁移对照，保留 19 个读方法、14 个写方法及各自的参数、返回类型和错误语义。异步保存的变化按第 5 节处理。

| 权限 | 方法 |
| --- | --- |
| 读 · 状态 | `status`、`applied`、`overview`、`latency`、`external_ip`、`events`、`log_read`、`router_options` |
| 读 · 配置 | `profiles`、`config_read`、`profile_view`、`profile_export`、`dns_rule_defaults`、`route_rule_defaults` |
| 读 · 策略、端点与内核 | `outbounds`、`group_state`、`tailscale_status`、`core_latest`、`core_install_status` |
| 写 · 服务与策略 | `control`、`mode_set`、`select`、`delay`、`group_update`、`core_install` |
| 写 · 配置 | `config_write`、`profile_create`、`profile_delete`、`profile_use`、`profile_rename`、`profile_import` |
| 写 · 端点 | `wireguard_keypair`、`tailscale_auth` |

长任务如内核安装应返回任务标识，通过状态接口查询。文件上传保持最小权限，服务端校验文件归属、大小和类型。[ubusio 的消息上限](https://github.com/ddffcczz/ubusio/blob/v0.3.0/options.go)约束整条消息。现有 1 MiB 文件加上 RPC 包装后可能超限。普通表单走差量提交，大文件导入使用受控临时上传标识，导出按同一版本分块读取。

### 交付和切换

- `hako` 改为按 CPU 架构构建，`luci-app-hako` 保持架构无关。同步调整 [CI](../.github/workflows/build.yml)、[软件包](../hako/Makefile)和[安装脚本](../install.sh)，按 `DISTRIB_ARCH` 选包。迁移当前 `common.sh` 中由 CI 和安装器共用的内核版本基线。
- 移除 Hako 自身的 UCI 配置时，同时清理 [LuCI 菜单](../luci-app-hako/root/usr/share/luci/menu.d/luci-app-hako.json)的 `depends.uci.hako`、对应 UCI ACL、软件包 conffiles 声明及 `procd_add_reload_trigger hako`。保留 LuCI 菜单、登录入口、ubus 方法授权和必要的系统 UCI 访问。
- 升级前备份版本 11 的 UCI、原生 JSON、扩展记录和订阅缓存。迁移到独立暂存区，对照配置、缓存和权限，检查运行结果，再切换存储和服务。迁移可重复执行，失败时仍能启动原版本。更早版本先通过原有升级链到达版本 11。
- 同机对照期间只允许一个后端写正式数据、管理 sing-box 和接管网络。正式切换先停止旧管理路径并注销旧对象，再由 Go 注册 `luci.hako`。失败时先停止新控制方，恢复旧包、配置和服务，核对连接与防火墙。确认成功后再清理旧文件和 Hako 自有的 cron 条目。

## 7. 实施顺序与验收

| 阶段 | 交付 | 验收依据 |
| --- | --- | --- |
| 1 · 常驻服务 | Go 工程、procd、ubusio、独立 `luci.hako.next` | 第 1 节隔离清单全部通过 |
| 2 · 存储 | 版本 12 文档模型、身份和 JSON 读写 | 未编辑字段、显式零值、重排、改名、复制与身份隔离 |
| 3 · 生成 | 订阅、策略组、端点和设备配置合并 | 使用 [tests/cases](../tests/cases/) 对照旧生成器，逐项解释差异 |
| 4 · 编辑与应用 | 版本检查、事务保存、防抖、状态与恢复 | 用模拟内核验证并发编辑、过期任务、写入中断、检查失败和切换回滚 |
| 5 · 运行环境 | 真实内核、系统网络、安装器、调度器 | 在隔离环境验证启动、退出、异常恢复、事件重订阅、接管和清理 |
| 6 · 前端接入 | 33 个 RPC 与异步保存交互 | 对照方法签名和 ACL，验证浏览器权限、版本冲突、失败提示、上传和导出 |
| 7 · 正式迁移 | 版本 11 升级、旧后端清理、分架构 APK | 全新安装、升级、断电恢复、回退和卸载，先验证 x86_64 与 ARM64 |

保留现有 [Web 测试](../web/tests/native.test.mjs)、[迁移与生成测试](../tests/run.sh)、[原生编辑](../tests/router-native.sh)、[订阅策略](../tests/router-policy.sh)、[端点](../tests/router-endpoints.sh)和[防火墙](../tests/router-firewall.sh)的行为断言。删除旧实现前，将依赖 ucode 的测试迁移到 Go 或通过同一组输入输出执行对照。

### 原型数据与目标

2026-12-23 在 OpenWrt 25.12.6、x86_64 双核 QEMU TCG 上以 Go 1.27.5 和 ubusio v0.3.0 进行了独立原型测试。每种实现完成 6,495 次本机计时调用，ubusio 返回值校验零失败。三次私有总线重启和三次发布方重启后均恢复通知。ARM64 和 MIPS 小端软浮点只验证了交叉编译。原型未替换正式对象，也未执行真实业务保存和内核重载。

| 指标 | 通信原型实测 | 完整后端初始目标 |
| --- | ---: | ---: |
| 静态二进制 | 2.70 MiB | ≤ 10 MiB |
| 每秒查询一次，60 秒后 RSS | 3.85 MiB | ≤ 16 MiB |
| 压测峰值 RSS | 8.86 MiB | ≤ 32 MiB |
| 浏览器状态查询 P50 | 4.8 ms | ≤ 20 ms |
| 浏览器读取 100 个模拟节点 P50 | 9.0 ms | ≤ 50 ms |
| 普通配置保存响应 | 未测 | ≤ 100 ms |

保存响应从前端提交计算到收到持久化确认。另行记录从提交到生效的耗时和失败恢复时间。验收时固定硬件、配置规模和并发度，同时记录 P50、P95、错误率与内存峰值。以上目标不代表完整后端已达到这些数值。
