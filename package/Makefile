HAKO_SERVER:=$(abspath $(CURDIR)/../server)
HAKO_WEB:=$(abspath $(CURDIR)/../web/dist)

# Keep the on-device layout identical for SDK builds and local deployments.
define Hako/InstallServer
	$(INSTALL_DIR) $(1)/etc/init.d $(1)/lib/upgrade/keep.d
	$(INSTALL_BIN) ./hako.init $(1)/etc/init.d/hako
	$(INSTALL_DATA) ./hako.upgrade $(1)/lib/upgrade/keep.d/hako

	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/hako
	$(INSTALL_DATA) ./luci/entry.js $(1)/www/luci-static/resources/view/hako/app.js
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./luci/menu.json $(1)/usr/share/luci/menu.d/luci-app-hako.json
	$(INSTALL_DATA) ./luci/acl.json $(1)/usr/share/rpcd/acl.d/luci-app-hako.json

	$(INSTALL_DIR) $(1)/usr/share/hako/template $(1)/usr/share/hako/rule-set
	$(INSTALL_BIN) ./scripts/run.sh ./scripts/core-install.sh $(1)/usr/share/hako/
	$(INSTALL_DATA) ./scripts/common.sh $(1)/usr/share/hako/
	$(INSTALL_DATA) ./template/*.json $(1)/usr/share/hako/template/
	$(INSTALL_DATA) ./rule-set/*.srs $(1)/usr/share/hako/rule-set/
	$(CP) $(HAKO_SERVER)/* $(1)/usr/share/hako/
endef

ifeq ($(MAKECMDGOALS),stage-server)
INSTALL_DIR:=install -d -m0755
INSTALL_BIN:=install -m0755
INSTALL_DATA:=install -m0644
CP:=cp -pR

.PHONY: stage-server
stage-server:
	@test -n "$(DESTDIR)" && test "$(abspath $(DESTDIR))" != /
	$(call Hako/InstallServer,$(DESTDIR))
else
include $(TOPDIR)/rules.mk

LUCI_NAME:=luci-app-hako
PKG_VERSION:=0.1.0
PKG_RELEASE:=17
PKG_FILE_DEPENDS:=$(HAKO_SERVER) $(HAKO_WEB)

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
	test -s $(HAKO_WEB)/index.html || { echo "Build the Hako web interface first: cd web && pnpm build" >&2; exit 1; }
endef

# Use LuCI's package metadata and lifecycle hooks with a custom file layout.
override define Package/luci-app-hako/install
	$(call Hako/InstallServer,$(1))
	echo "$(PKG_VERSION)-r$(PKG_RELEASE)" > $(1)/usr/share/hako/version
	$(INSTALL_DIR) $(1)/www/hako
	$(CP) $(HAKO_WEB)/* $(1)/www/hako/
endef

# apk runs post-deinstall only on removal. The private core is downloaded
# after installation and is not part of the package file list.
define Package/luci-app-hako/postrm
#!/bin/sh
[ -z "$${IPKG_INSTROOT}$${PKG_UPGRADE}" ] || exit 0
rm -f /usr/libexec/hako/sing-box /usr/libexec/hako/sing-box.new
rm -rf /usr/libexec/hako/.extract
rmdir /usr/libexec/hako 2>/dev/null || :
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
endif
