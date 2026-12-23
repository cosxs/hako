include $(TOPDIR)/rules.mk

PKG_NAME:=hako
PKG_VERSION:=0.1.0
PKG_RELEASE:=7

PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=cosxs

include $(INCLUDE_DIR)/package.mk

define Package/hako
  SECTION:=net
  CATEGORY:=Network
  TITLE:=A minimal sing-box client for OpenWrt
  URL:=https://github.com/cosxs/hako
  DEPENDS:=+firewall4 +ip-full +kmod-tun +kmod-nft-socket +kmod-inet-diag +kmod-nft-queue +ca-bundle +jsonfilter +uclient-fetch +ucode +ucode-mod-fs +ucode-mod-digest +ucode-mod-uclient +ucode-mod-uci +ucode-mod-socket +ucode-mod-ubus +ucode-mod-uloop
  PKGARCH:=all
endef

define Package/hako/description
  Run sing-box with a configuration generated from the profile in use, and
  route traffic through it.
endef

define Build/Compile
endef

define Package/hako/install
	$(INSTALL_DIR) $(1)/etc/init.d $(1)/lib/upgrade/keep.d $(1)/usr/share/hako
	$(INSTALL_BIN) ./files/hako.init $(1)/etc/init.d/hako
	$(INSTALL_DATA) ./files/hako.upgrade $(1)/lib/upgrade/keep.d/hako
	$(INSTALL_DATA) ./files/common.sh $(1)/usr/share/hako/
	$(INSTALL_BIN) ./files/run.sh ./files/core-install.sh $(1)/usr/share/hako/
	$(CP) ./files/ucode/* ./files/template ./files/rule-set $(1)/usr/share/hako/
	echo "$(PKG_VERSION)-r$(PKG_RELEASE)" > $(1)/usr/share/hako/version
endef

$(eval $(call BuildPackage,hako))
