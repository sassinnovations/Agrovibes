import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Image, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useNotificationPanel } from "../context/NotificationPanelContext";
import { navigateToPlantHealth, navigateToUserSearch, navigateToWeather } from "../navigation/navigationRef";
import { APP_BLACK, APP_DARK_BG, APP_LIME, APP_TEXT } from "../theme/appColors";
import { useTopChromeInset } from "../theme/topChromeInset";

export { useModalTopChromeInset, useTopChromeInset } from "../theme/topChromeInset";

function CountBadge({ count }: { count: number }) {
  const label = String(Math.min(99, count));
  const wide = label.length > 1;
  return (
    <View style={[styles.badge, wide ? styles.badgeWide : styles.badgeRound]}>
      <Text style={styles.badgeText} allowFontScaling={false}>
        {label}
      </Text>
    </View>
  );
}

export function AppTopBar() {
  const { openNotificationSheet, notificationUnreadCount } = useNotificationPanel();
  const topInset = useTopChromeInset();
  const { height: windowHeight } = useWindowDimensions();
  const compact = windowHeight > 0 && windowHeight < 700;

  return (
    <View style={[styles.topBar, { paddingTop: topInset }]}>
      <View style={[styles.topBarContent, compact ? styles.topBarContentCompact : null]}>
        <Image source={require("../../assets/crop vibe.png")} style={styles.logoImage} resizeMode="contain" />
        <View style={styles.actions}>
          <Pressable style={styles.iconBadge} onPress={navigateToPlantHealth} accessibilityLabel="Plant Doctor">
            <Ionicons name="leaf-outline" size={25} color={APP_TEXT} />
          </Pressable>
          <Pressable style={styles.iconBadge} onPress={navigateToWeather} accessibilityLabel="Weather">
            <Ionicons name="partly-sunny-outline" size={26} color={APP_TEXT} />
          </Pressable>
          <Pressable style={styles.iconBadge} onPress={navigateToUserSearch} accessibilityLabel="Search">
            <Ionicons name="search-outline" size={24} color={APP_TEXT} />
          </Pressable>
          <Pressable style={styles.iconBadge} onPress={openNotificationSheet} accessibilityLabel="Notifications">
            <Image source={require("../../assets/notifications.png")} style={styles.notificationIcon} resizeMode="contain" />
            {notificationUnreadCount > 0 ? <CountBadge count={notificationUnreadCount} /> : null}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    backgroundColor: "#161916",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.08)"
  },
  topBarContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    minHeight: 48,
    paddingHorizontal: 14,
    paddingBottom: 6
  },
  topBarContentCompact: {
    minHeight: 42,
    paddingBottom: 4
  },
  logoImage: { width: 128, height: 26, maxWidth: "44%" },
  actions: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#212621",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  notificationIcon: {
    width: 22,
    height: 22
  },
  badge: {
    position: "absolute",
    right: -4,
    top: -4,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  badgeRound: {
    width: 18,
    height: 18,
    borderRadius: 9
  },
  badgeWide: {
    minWidth: 22,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5
  },
  badgeText: {
    color: APP_BLACK,
    fontSize: 10,
    fontWeight: "800",
    textAlign: "center",
    lineHeight: Platform.OS === "ios" ? 11 : 12,
    ...(Platform.OS === "android"
      ? { includeFontPadding: false, textAlignVertical: "center" as const }
      : { marginTop: -0.5 })
  }
});
