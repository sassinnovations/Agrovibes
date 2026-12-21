import React from "react";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { APP_LIME } from "../theme/appColors";

type TabConfig = {
  label: string;
  renderIcon: (focused: boolean) => React.ReactNode;
};

const TAB_META: Record<string, TabConfig> = {
  Overview: {
    label: "Home",
    renderIcon: (focused) => (
      <Ionicons name={focused ? "home" : "home-outline"} size={22} color={focused ? APP_LIME : "#b9c4bd"} />
    )
  },
  Rental: {
    label: "Orders",
    renderIcon: (focused) => (
      <Ionicons name={focused ? "calendar" : "calendar-outline"} size={22} color={focused ? APP_LIME : "#b9c4bd"} />
    )
  },
  Listing: {
    label: "My Fleet",
    renderIcon: (focused) => (
      <MaterialCommunityIcons name="tractor" size={23} color={focused ? APP_LIME : "#b9c4bd"} />
    )
  },
  Services: {
    label: "Services",
    renderIcon: (focused) => (
      <Ionicons name={focused ? "construct" : "construct-outline"} size={21} color={focused ? APP_LIME : "#b9c4bd"} />
    )
  },
  Profile: {
    label: "Account",
    renderIcon: (focused) => (
      <Ionicons name={focused ? "person-circle" : "person-circle-outline"} size={23} color={focused ? APP_LIME : "#b9c4bd"} />
    )
  }
};

export function ProviderTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const bottomPad = Platform.OS === "web" ? 8 : Math.max(insets.bottom, 8);

  return (
    <View style={[styles.bar, { paddingBottom: bottomPad }]}>
      {state.routes.map((route, index) => {
        const focused = state.index === index;
        const meta = TAB_META[route.name] ?? {
          label: route.name,
          renderIcon: (isActive: boolean) => (
            <Ionicons name={isActive ? "grid" : "grid-outline"} size={21} color={isActive ? APP_LIME : "#b9c4bd"} />
          )
        };
        const onPress = () => {
          const event = navigation.emit({
            type: "tabPress",
            target: route.key,
            canPreventDefault: true
          });
          if (!focused && !event.defaultPrevented) {
            navigation.navigate(route.name);
          }
        };

        return (
          <Pressable
            key={route.key}
            onPress={onPress}
            style={[styles.item, focused ? styles.itemActive : null]}
            accessibilityRole="button"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={descriptors[route.key]?.options.tabBarAccessibilityLabel ?? meta.label}
          >
            {meta.renderIcon(focused)}
            <Text style={[styles.label, focused ? styles.labelActive : null]} numberOfLines={1}>
              {meta.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "stretch",
    backgroundColor: "#141714",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.1)",
    paddingTop: 6
  },
  item: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minHeight: 52,
    paddingVertical: 4
  },
  itemActive: {
    borderTopWidth: 2,
    borderTopColor: APP_LIME,
    marginTop: -6,
    paddingTop: 8
  },
  label: {
    color: "#b9c4bd",
    fontSize: 11,
    fontWeight: "600"
  },
  labelActive: {
    color: APP_LIME,
    fontWeight: "800"
  }
});
