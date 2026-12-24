# Hako 前端

Hako 的独立全屏界面，由路由器在 `/hako/` 提供，经 `/ubus` 调用常驻管理器 `luci.hako`。

前端使用 Vite、React、TypeScript、TanStack Router（Hash 路由）、TanStack Query 和 Tailwind v4。

## 开发

```sh
pnpm install --frozen-lockfile
HAKO_ROUTER=http://127.0.0.1:18081 pnpm dev
```

`HAKO_ROUTER` 是开发时 `/ubus` 转发到的路由器，默认 `http://127.0.0.1:18081`（测试容器的 LuCI 经 ssh 隧道）。不要指向正在使用的路由器。

## 组件安装

应用导航使用 [HeroUI v3](https://heroui.com/en/docs/react/components/drawer) 的 Button 和 Drawer。桌面侧栏折叠后保留图标导航，移动端使用左侧抽屉，两者共用 `src/app/navigation.ts` 中的页面列表。主内容随页面滚动，以便长列表按窗口位置渲染。

其他组件用项目内的 shadcn CLI 从 [ReUI 注册表](https://reui.io/docs/registry) 安装。`components.json` 选择了 Base UI、Vega 样式和 Lucide 图标。保留 CLI 生成的默认源码，业务交互放在调用处，主题颜色集中在 `src/index.css`。

```sh
pnpm exec shadcn add @reui/badge @reui/sortable @reui/autocomplete
pnpm exec shadcn add @reui/c-button-1 @reui/c-chart-13 @reui/c-sonner-1 --dry-run
```

ReUI 自有组件安装到 `src/components/reui/`。Button、Card、Chart 等基础组件通过 ReUI 的 `c-*` 示例引入，CLI 按示例依赖安装到 `src/components/ui/`。用 `--dry-run` 预览，去掉该选项执行安装。只保留项目需要的组件和依赖，排除 `src/components/examples/` 中的示例。通知使用 ReUI 示例引入的 Sonner。

## 检查与构建

使用 Node.js 24 或更高版本。前端测试通过 Node.js 直接加载 TypeScript，模拟 ubus 请求，不访问路由器。

```sh
pnpm lint
pnpm test
pnpm build
pnpm test:browser
```

浏览器回归使用 Playwright Core 控制 Chrome，直接读取生产构建，接口响应在本地模拟。默认使用系统 Chrome，可通过 `CHROME_BIN` 指定可执行文件。`pnpm bench:browser` 可测量 100、500、1,000 条本地节点和规则的渲染耗时。`HAKO_TEST_DIST` 可指向另一份已构建的前端作对照。

Vite 将生产构建写入 `web/dist/`。该目录由 Git 忽略。[OpenWrt 打包脚本](../package/Makefile) 将目录内容原样安装至 `/www/hako/`，浏览器测试直接读取同一份产物。[LuCI 入口](../package/luci/entry.js) 在登录后将浏览器跳转到 `/hako/`。

## 目录与依赖

| 目录 | 职责 |
| --- | --- |
| `src/app/` | 入口依赖、登录状态、导航和 Hash 路由。 |
| `src/api/` | ubus 调用、查询、配置版本、后台任务和缓存失效。 |
| `src/hooks/` | 编辑草稿、保存和长列表可见范围。 |
| `src/pages/` | 按路由懒加载。页面专用的弹窗和表单与所属页面放在一起。 |
| `src/components/` | 多个页面共用的界面组件。`fields.tsx` 提供基础表单，`rules/` 提供 DNS 和路由共用的规则编辑器。 |
| `src/components/ui/`、`src/components/reui/` | 仅保留实际使用的上游组件。 |
| `src/sing-box/` | 原生配置的 TypeScript 类型，通用参数放在 `shared/`。 |
| `src/lib/` | 配置差量、快照派生、字段转换和验证。这里的代码可以独立于页面使用。 |

`src/app/router.ts` 注册路由，`src/components/layout/app-shell.tsx` 提供页面框架。共享组件不导入页面，`lib` 不导入界面组件。Oxlint 检查这两项约束。

### 运行状态

上传、下载卡片每秒读取一次 `traffic`，通过按需加载的 Chart 和 Recharts 绘制曲线。管理服务通过一个本地 Clash API `/traffic` 长连接接收每秒速率，在内存中保留最近 60 个样本。数组按时间从早到晚排列，最后一项是当前速率，单位为字节每秒。切换页面和刷新浏览器不会清除历史。内核切换后重新采样。网络信息和活动连接仍由 `overview` 每两秒刷新。

### 内核设置

`src/pages/core/index.tsx` 的 `TABS` 统一声明标签、顺序和组件。每个功能目录用 `index.tsx` 作为界面入口，`config.ts` 负责读取表单初值、转换输入和提交原生配置。内核设置通用的校验辅助函数和布局常量放在 `core/form.ts`。

| 功能 | 相对 `src/pages/core/` 的目录 |
| --- | --- |
| 日志 | `log/` |
| DNS 基础设置弹窗 | `dns/` |
| DNS 服务器列表、内置 FakeIP、编辑弹窗 | `dns/servers/` |
| DNS 规则、内置规则和编辑弹窗 | `dns/rules/` |
| NTP | `ntp/` |
| HTTP 客户端列表和编辑弹窗 | `http-clients/` |
| sing-box API、面板和监听设置 | `api/` |
| Clash API 和缓存文件 | `experimental/` |

跨页面的 DNS 选项和标签引用检查分别放在 `src/lib/dns-choices.ts` 和 `src/lib/rule-references.ts`。路由规则页和出站策略页直接使用这些函数，无需导入内核设置页面。

DNS 服务器弹窗默认打开「基础」，TLS、QUIC、HTTPS 和 HTTP/3 在「基础」与「拨号字段」之间展示「TLS」。`local` 按普通服务器管理。只有 `fakeip` 保留在内置列表中，类型固定。

在 DNS 服务器表格上方点击「DNS 设置」打开基础设置弹窗。`final` 仅列出实际可用的解析服务器，新建配置默认选择「系统 DNS」。`optimistic.timeout` 以小时填写，默认 72 小时。`timeout` 以秒填写，默认 10 秒。

DNS 基础设置、服务器和规则共用 `useSave`，配置冲突时保留草稿。内置规则从当前配置读取，打开弹窗时才请求恢复模板。FakeIP 的标签和地址段独立保存，改名由后端更新引用。

### 路由规则

`src/pages/rules/index.tsx` 管理页签、配置查询和各列表独立的搜索词。`rules/`、`rule-sets/`、`settings/` 分别放置规则、规则集和设置的界面与 `config.ts`。页签之间共用的候选项集中在 `choices.ts`，出站选择器放在 `outbound-select.tsx`。

内置标记和执行顺序以服务端快照为准。只有打开内置规则弹窗时才查询恢复模板，模板不可用时也能编辑自定义规则。规则集使用 `SectionTable` 和 `DeleteSectionDialog`，在确认删除前检查引用。

### 出站策略

`src/pages/policy/nodes/` 管理节点草稿、字段和协议表单。`fields.ts` 定义字段显隐、选项和校验，`controls.tsx` 负责渲染，`config.ts` 负责读写。编辑已有节点时，关闭 TLS 或多路复用会保留已配置的参数。切换协议则按新协议重建配置。

`groups/` 管理策略组、成员与订阅。策略组扩展信息分为 `extra.hidden`、`extra.members` 和 `extra.subscription`。`subscription.enabled` 仅决定订阅是否参与更新及成员生成，和条目启停分开。编辑时的动态成员候选通过 `group_state` 复用配置生成器的成员展开与筛选。草稿只提交成员来源、前缀和筛选条件，使用已有订阅缓存。更新成功的时间仅用于展示和调度，不计入编辑版本。

`runtime/` 管理 Clash API 的成员切换、测速和轮询。节点和策略组共用菜单操作及延迟展示，运行时操作独立于配置保存。

### 端点配置

`src/pages/endpoints/` 使用公共卡片和菜单管理当前配置的端点。`wireguard/` 负责 WireGuard 草稿、对等方表格和原生字段转换。编辑对等方时先对这一项做差量合并，再更新 `peers`，保留其他项和未展示字段。密钥由 `wireguard_keypair` 调用设备上的 sing-box 生成，本机公钥只用于展示。

`profile.destinations` 供出站引用选择器共用。手动端点保留在 `profile.endpoints`，`profile.endpointRefs` 还包含来自启用订阅的只读引用。订阅只提供来源 ID、类型和最终标签，不进入编辑器的可写条目。端点和出站共享标签，分别保存在 `endpoints` 和 `outbounds` 中。只将用户显式选择的手动端点加入策略组。

`dialog.tsx` 负责页签与统一提交。协议目录中的 `use-draft.tsx` 各自保留草稿，按页签提供字段错误和保存前后的原生对象。公共 `saveEndpoint` 只提交变化，默认状态目录前缀由后端提供。`tailscale/` 管理端点字段与登录状态。状态弹窗只在打开时通过 `tailscale_status` 读取所选端点，重新认证和退出登录单独调用 `tailscale_auth`。登录链接不写入配置。原生 `ssh_server` 接受布尔值和对象，关闭时保留已有子选项。

路由规则的 `preferred_by` 引用端点，DNS 规则的 `preferred_by` 引用 DNS 服务器。普通与嵌套规则共用候选项和引用检查。Tailscale DNS 的 `endpoint` 只能选择已启用的 Tailscale 端点。

### 入站配置

`src/pages/takeover/` 的 `index.tsx` 管理卡片和删除确认，`inbound-dialog.tsx` 管理页签。TUN 使用 `tun/`，Mixed 和 TProxy 共用 `listeners/`。原生字段转换和校验位于 `src/lib/inbounds/`，页面保留表单布局。入站表单按编辑前后投影生成差量，保留未修改的属性、单位、单值或数组形式。

`api/config.ts` 提供入站查询，`lib/inbounds/device.ts` 提供启停写入和接管范围判断。Mixed 代理端口在入站配置页启停。删除弹窗查询具体引用，后端在保存时重新检查最终配置。

## 读取与保存

入站配置、出站策略、端点配置、路由规则和内核设置表单复用 `src/hooks/use-save.ts`。它在保存完成后提示并刷新相关缓存。拖动排序在刷新完成前使用本次提交的顺序，写入失败自动回到原快照。

`api/ubus.ts` 处理 LuCI 会话、JSON-RPC、超时和取消。`api/client.ts` 区分请求错误和应用状态。`api/config.ts` 读写带版本的配置。一次明确的版本冲突后，只有原条目仍存在、配置和身份相同、目标字段均未被修改时才尝试一次新版本写入。字段冲突、删除、排序和结果不明的写入不会自动重发。

`AppShell` 统一刷新运行状态，正常运行时共用 `status`，切换中用 `apply_status` 跟踪。出站模式只在运行状态页切换。出站策略直接使用配置快照中的 `groups`，批量测速最多四个并发，结束后统一刷新。日志读游标使用路由器返回的字节数，界面清空不会删除日志。

| 读取范围 | 内容 |
| --- | --- |
| `profile` | 当前配置的 DNS、NTP、HTTP 客户端、出站、端点、路由和规则集，加上本机日志、sing-box API、Clash API 和缓存文件 |
| `groups` | 当前策略组和订阅成员 |
| `inbound` | 全部入站，供规则集引用检查和本机接管设置共用 |
| `config_references` 携带 `inbound_id` | 指定入站被其他入站、API 监听、各配置的 DNS 和路由规则引用的位置 |
| `settings` | Hako 自身的日志清理、测速和路由器接管设置，只接受白名单中的 UCI 选项 |

原生快照包含 `items` 和 `revision`。每项的 `kind` 和 `id` 用于定位，`value` 是内核对象，`extra` 是 Hako 扩展。引用使用原生标签。DNS 服务器、DNS 规则、路由规则、规则集分别管理，不重复出现在基础设置对象中。逻辑规则的 `rules` 保留为嵌套数组。

### 表单开发

拨号和监听分别在 `components/dial-fields.tsx` 和 `components/listen-fields.tsx` 中编排字段，读写和校验分别放在 `lib/dial.ts` 和 `lib/listen.ts`。两者复用 `sing-box/shared/socket.ts` 的原生类型和 `lib/socket.ts` 的公共校验。`detour` 在拨号中引用出站，在监听中引用入站。`ListenFields` 的 `hiddenFields` 可按字段名隐藏控件，默认展示全部参数。隐藏字段仍保留在草稿和原生配置中。

`components/tls/` 分别维护 TLS 基础设置、连接、服务器证书、客户端证书、ECH、uTLS 和 Reality。`TlsFields` 与 `TlsFieldsRow` 接受相同的 `groups` 和 `required` 参数。基础设置始终展示，业务模块可通过 `groups` 隐藏其他分组。需要 TLS 时传入 `required`，使开关保持开启且不可操作。`groups` 只影响展示和可见字段的校验。生成原生 TLS 配置时不传分组信息，切换版本不会因分组隐藏而删除已填写的字段。

1. 在 `src/sing-box/` 定义原生类型。在表单边界处理未完成的数字输入、单位、请求头行等显示差异。TLS、拨号字段、匹配条件和子规则直接传递对象或数组。
2. 用 `editItem` 比较初始草稿和当前草稿，将变化合回原始值。未编辑的字段保留原始类型和缺省状态。切换协议时重新构造对应协议的字段。
3. 调用 `applyEdits` 提交配置改动。入站使用独立的 `applyNativeEdits` 快照。只保存开关或订阅属性时通过 `extra` 提交。保持原始版本号，冲突后重新读取。

### 写入约定

- `add` 创建条目。`set` 仅写入变化的顶层字段，嵌套对象和列表按字段替换。用 `unset` 显式移除可选字段。数值零、布尔值 false 和空字符串有各自的含义。
- `delete` 删除指定项。`order` 排列同类项，保留受保护条目的顺序。`restore` 从设备自带模板恢复指定类别的规则。
- [配置编辑器](../server/config/editor.uc) 在写锁内检查快照、更新引用和扩展信息。[存储模块](../server/store/) 持久化修改和订阅结果，[内核应用模块](../server/core/apply.uc) 负责应用与运行状态回退。
