import { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import { Asset } from "expo-asset";
import React from "react";
import {
  Image,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../auth/AuthContext";
import { subscribeHomeReelImmersive } from "../navigation/homeReelImmersiveBridge";
import { UserAvatar } from "../components/UserAvatar";
import { DEACTIVATED_CHROME_OPACITY, useIsAccountDeactivated } from "../components/DeactivatedAccountGate";
import { useNotificationPanel } from "../context/NotificationPanelContext";
import { useLanguage } from "../localization/LanguageContext";
import { APP_BLACK, APP_LIME } from "../theme/appColors";
import { stripLegacyCloudinaryUrl } from "../utils/mediaUrls";

type Props = BottomTabBarProps & { onCreatePress: () => void; createFocused?: boolean };

const TAB_BG = "#141714";
const MUTED = "#9ba6a0";
const BRAND_ACCENT = APP_LIME;
const TAB_ICON_SIZE = 24;

function TabChatIcon({ focused }: { focused: boolean }) {
  return (
    <View style={[styles.chatIconPill, focused ? styles.chatIconPillActive : styles.chatIconPillIdle]}>
      <Ionicons
        name={focused ? "chatbubble-ellipses" : "chatbubble-ellipses-outline"}
        size={19}
        color={focused ? "#121412" : "#e2eae5"}
      />
    </View>
  );
}

const BOTTOM_TAB_ICONS = {
  messages: {
    active: require("../../assets/bottom-icons/chat-active.svg"),
    inactive: require("../../assets/bottom-icons/chat.svg")
  },
  create: {
    active: require("../../assets/bottom-icons/create-active.svg"),
    inactive: require("../../assets/bottom-icons/create.svg")
  },
  profile: {
    active: require("../../assets/bottom-icons/profile-active.svg"),
    inactive: require("../../assets/bottom-icons/profile.svg")
  }
} as const;

type SvgIconModule = number | string | { uri?: string; default?: string };

function iconModuleToUri(module: SvgIconModule): string | null {
  if (typeof module === "string" && module.length > 0) return module;
  if (typeof module === "object" && module !== null) {
    if (typeof module.uri === "string" && module.uri.length > 0) return module.uri;
    if (typeof module.default === "string" && module.default.length > 0) return module.default;
  }
  if (typeof module === "number") {
    const resolver = (Image as unknown as { resolveAssetSource?: (asset: number) => { uri?: string } | undefined })
      .resolveAssetSource;
    if (typeof resolver !== "function") return null;
    const resolved = resolver(module);
    return resolved?.uri ?? null;
  }
  return null;
}

function TabSvgIcon({
  focused,
  icons,
  size = TAB_ICON_SIZE,
  fallbackName
}: {
  focused: boolean;
  icons: { active: SvgIconModule; inactive: SvgIconModule };
  size?: number;
  fallbackName?: keyof typeof Ionicons.glyphMap;
}) {
  const module = focused ? icons.active : icons.inactive;
  const [uri, setUri] = React.useState<string | null>(() => iconModuleToUri(module));
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    const direct = iconModuleToUri(module);
    setUri(direct);
    setFailed(false);
    if (direct) return;

    let cancelled = false;
    void (async () => {
      try {
        const asset = Asset.fromModule(module as number | string);
        await asset.downloadAsync();
        const nextUri = asset.localUri ?? asset.uri;
        if (!cancelled && nextUri) setUri(nextUri);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [module]);

  if (!uri || failed) {
    return (
      <Ionicons
        name={fallbackName ?? (focused ? "ellipse" : "ellipse-outline")}
        size={size}
        color={focused ? BRAND_ACCENT : MUTED}
      />
    );
  }

  if (Platform.OS === "web") {
    return React.createElement("img", {
      src: uri,
      alt: "",
      style: { width: size, height: size, display: "block", objectFit: "contain" },
      onError: () => setFailed(true)
    });
  }

  try {
    const { SvgUri } = require("react-native-svg") as typeof import("react-native-svg");
    return <SvgUri uri={uri} width={size} height={size} onError={() => setFailed(true)} />;
  } catch {
    return (
      <Ionicons
        name={fallbackName ?? (focused ? "ellipse" : "ellipse-outline")}
        size={size}
        color={focused ? BRAND_ACCENT : MUTED}
      />
    );
  }
}

function TabCreateIcon({ focused, size = TAB_ICON_SIZE }: { focused: boolean; size?: number }) {
  return <TabSvgIcon focused={focused} icons={BOTTOM_TAB_ICONS.create} size={size} fallbackName="add-circle-outline" />;
}

function TabProfileIcon({ focused }: { focused: boolean }) {
  const { user } = useAuth();
  const avatarUri = stripLegacyCloudinaryUrl(user?.avatarUrl) || "";
  const displayName = user?.fullName || user?.username || "U";

  if (!avatarUri) {
    return (
      <TabSvgIcon
        focused={focused}
        icons={BOTTOM_TAB_ICONS.profile}
        size={TAB_ICON_SIZE}
        fallbackName={focused ? "person-circle" : "person-circle-outline"}
      />
    );
  }

  const ringSize = TAB_ICON_SIZE;
  const photoSize = focused ? ringSize - 4 : ringSize;

  return (
    <View
      style={[
        styles.profileAvatarRing,
        { width: ringSize, height: ringSize, borderRadius: ringSize / 2 },
        focused ? styles.profileAvatarRingFocused : styles.profileAvatarRingIdle
      ]}
    >
      <UserAvatar
        uri={avatarUri}
        name={displayName}
        size={photoSize}
        borderRadius={photoSize / 2}
        fallbackBackgroundColor="#1f2328"
        initialsColor={BRAND_ACCENT}
      />
    </View>
  );
}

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

type TabSlotProps = {
  focused: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  label?: string;
  children: React.ReactNode;
  showBadge?: number;
  iconVariant?: "default" | "logo";
  dimmed?: boolean;
  disabled?: boolean;
};

function TabSlot({
  focused,
  onPress,
  accessibilityLabel,
  label,
  children,
  showBadge = 0,
  iconVariant = "default",
  dimmed = false,
  disabled = false
}: TabSlotProps) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={[styles.tabItem, focused ? styles.tabItemFocused : null, dimmed ? styles.tabItemDimmed : null]}
      accessibilityRole="button"
      accessibilityState={{ selected: focused, disabled }}
      accessibilityLabel={accessibilityLabel}
    >
      <View style={styles.iconWrap}>
        <View style={iconVariant === "logo" ? styles.logoIconBox : styles.tabIconBox}>{children}</View>
        {showBadge > 0 ? <CountBadge count={showBadge} /> : null}
      </View>
      {label ? (
        <Text style={[styles.tabLabel, focused ? styles.tabLabelActive : null]} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function MainTabBar({ state, navigation, onCreatePress, createFocused = false }: Props) {
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const isAccountDeactivated = useIsAccountDeactivated();
  const bottomPad = Platform.OS === "web" ? 0 : Math.max(insets.bottom, 10);
  const { messageUnreadCount } = useNotificationPanel();
  const [reelImmersiveActive, setReelImmersiveActive] = React.useState(false);
  const [keyboardVisible, setKeyboardVisible] = React.useState(false);

  React.useEffect(() => subscribeHomeReelImmersive(setReelImmersiveActive), []);

  React.useEffect(() => {
    const showEvt = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvt, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvt, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  if (reelImmersiveActive || keyboardVisible) return null;

  const isRouteFocused = (routeName: string) => {
    const route = state.routes.find((r) => r.name === routeName);
    if (!route) return false;
    return state.index === state.routes.indexOf(route);
  };

  const pressRoute = (routeName: string) => {
    const route = state.routes.find((r) => r.name === routeName);
    if (!route) return;
    const isFocused = state.index === state.routes.indexOf(route);
    const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
    if (event.defaultPrevented) return;
    if (!isFocused) navigation.navigate(route.name);
  };

  const homeFocused = isRouteFocused("Home");
  const searchFocused = isRouteFocused("Search");
  const messagesFocused = isRouteFocused("Messages");
  const profileFocused = isRouteFocused("Profile");

  return (
    <View style={[styles.wrap, { paddingBottom: bottomPad }]}>
      <View style={styles.row}>
        <TabSlot
          focused={homeFocused}
          onPress={() => pressRoute("Home")}
          accessibilityLabel="Home"
          iconVariant="logo"
          dimmed={isAccountDeactivated}
        >
          <Image
            source={require("../../assets/crop vibe.png")}
            style={styles.logoImage}
            resizeMode="contain"
          />
        </TabSlot>

        <TabSlot
          focused={searchFocused}
          onPress={() => pressRoute("Search")}
          accessibilityLabel="Rentals"
          label="Rentals"
          dimmed={isAccountDeactivated}
        >
          <Ionicons
            name={searchFocused ? "construct" : "construct-outline"}
            size={TAB_ICON_SIZE}
            color={searchFocused ? BRAND_ACCENT : MUTED}
          />
        </TabSlot>

        <TabSlot
          focused={createFocused}
          onPress={onCreatePress}
          accessibilityLabel={t("tabCreate")}
          label={t("tabCreate")}
          dimmed={isAccountDeactivated}
          disabled={isAccountDeactivated}
        >
          <TabCreateIcon focused={createFocused} />
        </TabSlot>

        <TabSlot
          focused={messagesFocused}
          onPress={() => pressRoute("Messages")}
          accessibilityLabel="Chat"
          label="Chat"
          showBadge={messageUnreadCount}
          dimmed={isAccountDeactivated}
        >
          <TabChatIcon focused={messagesFocused} />
        </TabSlot>

        {/* Was Learn */}
        <TabSlot
          focused={profileFocused}
          onPress={() => pressRoute("Profile")}
          accessibilityLabel="Profile"
          label="Profile"
          dimmed={isAccountDeactivated}
        >
          <TabProfileIcon focused={profileFocused} />
        </TabSlot>

        {/*
        <TabSlot
          focused={marketFocused}
          onPress={() => pressRoute("Market")}
          accessibilityLabel={t("tabMarket")}
          label={t("tabMarket")}
        >
          <TabSvgIcon routeName="Market" focused={marketFocused} size={TAB_ICON_SIZE} />
        </TabSlot>

        <TabSlot
          focused={servicesFocused}
          onPress={() => pressRoute("Services")}
          accessibilityLabel={t("tabCommunity")}
          label={t("tabCommunity")}
        >
          <TabSvgIcon routeName="Services" focused={servicesFocused} size={TAB_ICON_SIZE} />
        </TabSlot>

        <TabSlot
          focused={learnFocused}
          onPress={() => pressRoute("Learn")}
          accessibilityLabel="Learn"
          label="Learn"
        >
          <TabSvgIcon routeName="Learn" focused={learnFocused} size={TAB_ICON_SIZE} />
        </TabSlot>
        */}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: TAB_BG,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.09)",
    paddingTop: 6
  },
  row: {
    flexDirection: "row",
    alignItems: "stretch",
    justifyContent: "space-between",
    paddingHorizontal: 8
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 0,
    paddingVertical: 7,
    paddingHorizontal: 2
  },
  tabItemFocused: {
    borderTopWidth: 2,
    borderTopColor: BRAND_ACCENT,
    marginTop: -6,
    paddingTop: 11
  },
  tabItemDimmed: {
    opacity: DEACTIVATED_CHROME_OPACITY
  },
  iconWrap: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center"
  },
  tabIconBox: {
    minWidth: TAB_ICON_SIZE,
    height: 28,
    alignItems: "center",
    justifyContent: "center"
  },
  chatIconPill: {
    width: 38,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1
  },
  chatIconPillActive: {
    backgroundColor: BRAND_ACCENT,
    borderColor: BRAND_ACCENT,
    shadowColor: BRAND_ACCENT,
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 }
  },
  chatIconPillIdle: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderColor: "rgba(255,255,255,0.12)"
  },
  logoIconBox: {
    width: 66,
    height: 28,
    alignItems: "center",
    justifyContent: "center"
  },
  logoImage: {
    width: 66,
    height: 17.3271484375,
    opacity: 1
  },
  profileAvatarRing: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden"
  },
  profileAvatarRingFocused: {
    borderWidth: 2,
    borderColor: BRAND_ACCENT
  },
  profileAvatarRingIdle: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.35)"
  },
  tabLabel: {
    marginTop: 3,
    fontSize: 10,
    lineHeight: 12,
    fontWeight: "600",
    color: MUTED
  },
  tabLabelActive: { color: BRAND_ACCENT, fontWeight: "700" },
  badge: {
    position: "absolute",
    top: -5,
    right: -8,
    minWidth: 16,
    height: 16,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: TAB_BG
  },
  badgeRound: {
    width: 16,
    borderRadius: 8,
    paddingHorizontal: 0
  },
  badgeWide: {
    borderRadius: 8,
    paddingHorizontal: 4
  },
  badgeText: {
    color: APP_BLACK,
    fontSize: 9,
    fontWeight: "800",
    lineHeight: 11
  }
});
