# Hako

基于 [sing-box](https://sing-box.sagernet.org/zh-Hans/) 的 OpenWrt 透明代理插件。

## 环境要求

- OpenWrt 25.12
- firewall4

## 安装与更新

确认[最新发行版](https://github.com/cosxs/hako/releases/latest) 包含 `luci-app-hako.apk` 和校验文件后，以 `root` 身份通过 SSH 登录路由器，执行以下命令。

```sh
wget -O - https://github.com/cosxs/hako/raw/main/scripts/install.sh | sh
```

Hako 首次安装时自动下载专用的 sing-box 内核，升级时仅在内核缺失或版本过低时下载。

打开 LuCI **服务 → Hako**，在 **运行状态** 点击 **启用并启动**。

## 卸载

```sh
wget -O - https://github.com/cosxs/hako/raw/main/scripts/uninstall.sh | sh
```

卸载时一并移除 Hako 专用内核，保留配置、订阅和系统单独安装的 sing-box。
