import React from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNotificationPanel } from "../../../context/NotificationPanelContext";
import { useLanguage } from "../../../localization/LanguageContext";
import { navigateToHome, navigateToWeather } from "../../../navigation/navigationRef";
import { APP_LIME, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../../theme/appColors";

const BG = "#161916";
const SCREEN_BG = "#121412";
const CROP_VIBE_MARK = require("../../../../assets/crop vibe.png");

export function ProviderChromeHeader({
  onBellPress
}: {
  onBellPress?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { t } = useLanguage();
  const { openNotificationSheet, notificationUnreadCount } = useNotificationPanel();
  const handleBell = onBellPress ?? openNotificationSheet;
  return (
    <View style={[styles.wrap, { paddingTop: Math.max(insets.top, 10) }]}>
      <View style={styles.bar}>
        <Image source={CROP_VIBE_MARK} style={styles.brand} resizeMode="contain" accessibilityLabel="CropVibe" />
        <View style={styles.actions}>
          <Pressable
            style={styles.feedExitBtn}
            onPress={navigateToHome}
            accessibilityRole="button"
            accessibilityLabel={t("providerBackToFeed")}
            hitSlop={8}
          >
            <Ionicons name="home-outline" size={14} color={APP_TEXT_ON_LIME} />
            <Text style={styles.feedExitText}>{t("providerBackToFeed")}</Text>
          </Pressable>
          <Pressable
            style={styles.bellBtn}
            onPress={navigateToWeather}
            accessibilityRole="button"
            accessibilityLabel="Weather"
            hitSlop={10}
          >
            <Ionicons name="partly-sunny-outline" size={20} color={APP_LIME} />
          </Pressable>
          <Pressable
            style={styles.bellBtn}
            onPress={handleBell}
            accessibilityRole="button"
            accessibilityLabel="Notifications"
            hitSlop={10}
          >
            <Ionicons name="notifications-outline" size={20} color={APP_LIME} />
            {notificationUnreadCount > 0 ? (
              <View style={styles.bellBadge}>
                <Text style={styles.bellBadgeText}>{Math.min(99, notificationUnreadCount)}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

export function ProviderEmptyState({
  title,
  subtitle
}: {
  title: string;
  subtitle?: string;
}) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {subtitle ? <Text style={styles.emptySub}>{subtitle}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    backgroundColor: BG,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.1)"
  },
  bar: {
    height: 54,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  feedExitBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6
  },
  feedExitText: {
    color: APP_TEXT_ON_LIME,
    fontSize: 12,
    fontWeight: "800"
  },
  brand: {
    width: 120,
    height: 26,
    maxWidth: "38%"
  },
  bellBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#212621",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  bellBadge: {
    position: "absolute",
    top: -3,
    right: -3,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3
  },
  bellBadgeText: {
    color: APP_TEXT_ON_LIME,
    fontSize: 9,
    fontWeight: "800"
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    backgroundColor: SCREEN_BG,
    paddingBottom: 100
  },
  emptyTitle: {
    color: APP_LIME,
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center"
  },
  emptySub: {
    marginTop: 8,
    color: APP_TEXT_MUTED,
    fontSize: 13,
    textAlign: "center",
    lineHeight: 18
  }
});
