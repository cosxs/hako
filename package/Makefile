include $(TOPDIR)/rules.mk

LUCI_NAME:=luci-app-hako
PKG_VERSION:=0.1.0
PKG_RELEASE:=14

HAKO_SERVER:=$(abspath $(CURDIR)/../server)
PKG_FILE_DEPENDS:=$(HAKO_SERVER)

PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=cosxs

LUCI_TITLE:=Hako - A minimal sing-box client for OpenWrt
LUCI_MAINTAINER:=$(PKG_MAINTAINER)
LUCI_URL:=https://github.com/cosxs/hako
LUCI_DEPENDS:=+luci-base +firewall4 +ip-full +kmod-tun +kmod-nft-socket \
	+kmod-inet-diag +kmod-nft-queue +ca-bundle +jsonfilter +uclient-fetch \
	+ucode +ucode-mod-fs +ucode-mod-digest +ucode-mod-uclient +ucode-mod-uci \
	+ucode-mod-socket +ucode-mod-ubus +ucode-mod-uloop
LUCI_PKGARCH:=all

define Build/Prepare/luci-app-hako
	test -s $(PKG_BUILD_DIR)/root/www/hako/index.html || { echo "Build the Hako web interface first: cd web && pnpm build" >&2; exit 1; }
	$(CP) $(HAKO_SERVER)/* $(PKG_BUILD_DIR)/root/usr/share/hako/
	echo "$(PKG_VERSION)-r$(PKG_RELEASE)" > $(PKG_BUILD_DIR)/root/usr/share/hako/version
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
