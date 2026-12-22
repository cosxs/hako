# Hako 前端

Hako 的独立全屏界面，由路由器在 `/hako/` 提供，经 `/ubus` 调用 rpcd。

- 技术栈：Vite、React、TypeScript、TanStack Router（hash 路由）、TanStack Query、Tailwind v4、shadcn/ui（Base UI，vega 风格）、ReUI。
- 组件用 shadcn 和 ReUI 的默认组件，加进项目后不改源码；颜色来自设计系统，写在 `src/index.css`。

## 开发

```sh
pnpm install --frozen-lockfile
HAKO_ROUTER=http://127.0.0.1:18081 pnpm dev
```

`HAKO_ROUTER` 是开发时 `/ubus` 转发到的路由器，默认 `http://127.0.0.1:18081`（测试容器的 LuCI 经 ssh 隧道）。不要指向正在使用的路由器。

## 构建

```sh
pnpm lint
pnpm build
```

产物输出到 `../luci-app-hako/root/www/hako/`，随 luci-app-hako 安装到 `/www/hako/`，经 `http://路由器/hako/` 访问。构建产物不进 git。

不放在 `htdocs/` 下：luci.mk 会对 `htdocs/` 里的 JS、CSS 跑 jsmin 和 csstidy，jsmin 会改写模板字符串，损坏 Vite 的产物；`root/` 下的文件原样安装。

## 目录与依赖

| 目录 | 职责 |
| --- | --- |
| `src/pages/` | 按路由懒加载。页面专用的弹窗和表单与所属页面放在一起。 |
| `src/components/` | 多个页面共用的界面组件。`fields.tsx` 提供基础表单，`rules/` 提供 DNS 和路由共用的规则编辑器。 |
| `src/components/ui/`、`src/components/reui/` | 仅保留实际使用的上游组件。 |
| `src/lib/` | 配置读写、字段转换、验证和查询。这里的代码可以独立于页面使用。 |

`src/router.tsx` 注册路由，`src/components/app-shell.tsx` 提供页面框架。共享组件不导入页面，`lib` 不导入界面组件。Oxlint 检查这两项约束。

## 保存配置

`lib/ubus.ts` 负责 LuCI 会话和 JSON-RPC。`lib/config.ts` 通过 `config_read` 读取表单视图。保存时，在本次操作内构造 `ConfigEdit`，调用一次 `applyEdits` 提交关联改动。例如，逻辑路由规则的父规则、子规则和顺序应一起提交。

表单中的 section ID 只用于定位配置项。路由器负责将 ID 转回 sing-box 标签，更新引用，并把变更合入原生 JSON。原始配置与运行配置的区别见[配置文件](../README.md#配置文件)。
