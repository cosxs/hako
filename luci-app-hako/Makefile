include $(TOPDIR)/rules.mk

PKG_VERSION:=0.1.0
PKG_RELEASE:=2

PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=cosxs

LUCI_TITLE:=Hako web interface and LuCI integration
LUCI_DEPENDS:=+luci-base +hako
LUCI_PKGARCH:=all

define Build/Prepare/luci-app-hako
	test -s $(PKG_BUILD_DIR)/root/www/hako/index.html || { echo "Build the Hako web interface first: cd web && pnpm build" >&2; exit 1; }
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
