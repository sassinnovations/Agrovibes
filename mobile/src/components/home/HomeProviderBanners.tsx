import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../../auth/AuthContext";
import { navigationRef } from "../../navigation/navigationRef";
import { syncProviderRegistrationFromApi, type ProviderApprovalStatus } from "../../services/providerWorkflow";
import { APP_LIME } from "../../theme/appColors";

export function HomeProviderBanners() {
  const { token } = useAuth();
  const [status, setStatus] = useState<ProviderApprovalStatus | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void (async () => {
        const next = await syncProviderRegistrationFromApi(token).catch(() => "not_submitted" as const);
        if (!active) return;
        setStatus(next);
      })();
      return () => {
        active = false;
      };
    }, [token])
  );

  const openOnboarding = () => {
    if (navigationRef.isReady()) navigationRef.navigate("ProviderOnboarding");
  };

  const openDashboard = () => {
    if (navigationRef.isReady()) navigationRef.navigate("ProviderMain", { screen: "Overview" });
  };

  if (!status) return null;

  if (status === "rejected" || status === "not_submitted") {
    return (
      <Pressable onPress={openOnboarding} accessibilityRole="button" accessibilityLabel="Register as a provider">
        <LinearGradient
          colors={["#1E2914", "#1B2314", "#161916"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.promo}
        >
          <View style={styles.iconWell}>
            <MaterialCommunityIcons name="tractor" size={20} color={APP_LIME} />
          </View>
          <View style={styles.copy}>
            <Text style={styles.kickerBadge}>PARTNER PROGRAM</Text>
            <Text style={styles.title} numberOfLines={1}>Become a Provider</Text>
          </View>
          <View style={styles.rightMeta}>
            <Text style={styles.rightHint} numberOfLines={1}>List tractors, drones & land</Text>
            <Ionicons name="chevron-forward" size={16} color={APP_LIME} />
          </View>
        </LinearGradient>
      </Pressable>
    );
  }

  if (status === "pending") {
    return (
      <Pressable onPress={openDashboard} accessibilityRole="button" accessibilityLabel="Provider registration pending">
        <View style={styles.pending}>
          <View style={styles.pendingIcon}>
            <MaterialCommunityIcons name="file-document-outline" size={20} color="#f0c36a" />
          </View>
          <View style={styles.copy}>
            <Text style={styles.pendingKicker}>PROVIDER KYC</Text>
            <Text style={styles.title} numberOfLines={1}>Application Under Review</Text>
          </View>
          <View style={styles.pendingBadge}>
            <Text style={styles.pendingText}>Pending</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color="#f0a04a" />
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable onPress={openDashboard} accessibilityRole="button" accessibilityLabel="Open provider dashboard">
      <LinearGradient
        colors={["#232F15", "#1C2415", "#161916"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.dashboard}
      >
        <View style={styles.iconWell}>
          <MaterialCommunityIcons name="home-analytics" size={20} color={APP_LIME} />
        </View>
        <View style={styles.copy}>
          <Text style={styles.kickerBadge}>Verified partner</Text>
          <Text style={styles.title} numberOfLines={1}>Provider Dashboard</Text>
        </View>
        <View style={styles.rightMeta}>
          <Text style={styles.rightHint} numberOfLines={1}>Manage listings & orders</Text>
          <Ionicons name="chevron-forward" size={16} color={APP_LIME} />
        </View>
      </LinearGradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  promo: {
    marginHorizontal: 12,
    marginTop: 4,
    marginBottom: 6,
    minHeight: 54,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.24)",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10
  },
  pending: {
    marginHorizontal: 12,
    marginTop: 4,
    marginBottom: 6,
    minHeight: 54,
    borderRadius: 14,
    backgroundColor: "#241E12",
    borderWidth: 1,
    borderColor: "rgba(240, 195, 106, 0.34)",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10
  },
  pendingIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(240, 195, 106, 0.14)",
    alignItems: "center",
    justifyContent: "center"
  },
  pendingKicker: {
    color: "#f0c36a",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.3
  },
  pendingBadge: {
    borderWidth: 1,
    borderColor: "#d08a3a",
    backgroundColor: "rgba(208, 138, 58, 0.18)",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  pendingText: {
    color: "#f0a04a",
    fontSize: 10,
    fontWeight: "800"
  },
  dashboard: {
    marginHorizontal: 12,
    marginTop: 4,
    marginBottom: 6,
    minHeight: 54,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.26)",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10
  },
  iconWell: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    alignItems: "center",
    justifyContent: "center"
  },
  copy: {
    flex: 1,
    minWidth: 0
  },
  kickerBadge: {
    color: APP_LIME,
    fontSize: 11,
    fontWeight: "700"
  },
  title: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "800",
    marginTop: 1
  },
  rightMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    maxWidth: "46%"
  },
  rightHint: {
    color: "#9aa59d",
    fontSize: 11,
    fontWeight: "600",
    flexShrink: 1
  }
});
