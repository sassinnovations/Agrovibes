import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { CommonActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../../../auth/AuthContext";
import {
  getProviderRegistrationDraft,
  syncProviderRegistrationFromApi,
  type ProviderApprovalStatus,
  type ProviderRegistrationDraft
} from "../../../services/providerWorkflow";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../../theme/appColors";
import { ProviderChromeHeader } from "./ProviderChrome";

export function ProviderProfileScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<any>>();
  const { token, user } = useAuth();
  const [status, setStatus] = useState<ProviderApprovalStatus>("not_submitted");
  const [draft, setDraft] = useState<ProviderRegistrationDraft | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void Promise.all([syncProviderRegistrationFromApi(token), getProviderRegistrationDraft()])
        .then(([nextStatus, nextDraft]) => {
          if (!active) return;
          setStatus(nextStatus);
          setDraft(nextDraft);
        })
        .catch(() => undefined);
      return () => {
        active = false;
      };
    }, [token])
  );

  const switchToFarmerApp = () => {
    navigation.dispatch(
      CommonActions.reset({
        index: 0,
        routes: [{ name: "Main" }]
      })
    );
  };

  const displayName = draft?.businessName?.trim() || draft?.fullName?.trim() || user?.fullName?.trim() || "Partner";
  const bankReady = Boolean(draft?.bankVerified);
  const payoutLinked = Boolean(draft?.razorpayAccountId);
  const initials = displayName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <LinearGradient
          colors={["#122B1A", "#193A23", "#111813"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.profileHero}
        >
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials || "P"}</Text>
          </View>
          <View style={styles.heroCopy}>
            <Text style={styles.heroTitle} numberOfLines={1}>
              {displayName}
            </Text>
            <Text style={styles.heroMeta} numberOfLines={1}>
              {draft?.phone || user?.phone || user?.email || "Verified CropVibe Partner"}
            </Text>
            <View style={styles.statusChip}>
              <Ionicons
                name={status === "approved" ? "shield-checkmark" : "time-outline"}
                size={12}
                color={APP_LIME}
              />
              <Text style={styles.statusChipText}>
                {status === "approved"
                  ? "Verified Partner"
                  : status === "pending"
                    ? "KYC Pending"
                    : "Registration Incomplete"}
              </Text>
            </View>
          </View>
        </LinearGradient>

        <Text style={styles.sectionLabel}>Business & Payouts</Text>
        <Pressable
          style={styles.rowCard}
          onPress={() => navigation.navigate("ProviderBankDetails", { purpose: "payouts" })}
          accessibilityRole="button"
        >
          <View style={styles.rowIconWell}>
            <Ionicons name="business-outline" size={20} color={APP_LIME} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>Bank Account Details</Text>
            <Text style={styles.rowSub}>
              {bankReady ? `${draft?.holderName || "Account"} · Verified` : "Add bank account & IFSC"}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={APP_TEXT_MUTED} />
        </Pressable>

        <Pressable
          style={styles.rowCard}
          onPress={() => navigation.navigate("ProviderPayouts")}
          accessibilityRole="button"
        >
          <View style={styles.rowIconWell}>
            <Ionicons name="wallet-outline" size={20} color={APP_LIME} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>Payout Account (Razorpay)</Text>
            <Text style={styles.rowSub}>
              {payoutLinked ? "Linked for instant partner payouts" : "Configure payout routing & address"}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={APP_TEXT_MUTED} />
        </Pressable>

        <Pressable
          style={styles.rowCard}
          onPress={() => navigation.navigate("ProviderNewListing")}
          accessibilityRole="button"
        >
          <View style={styles.rowIconWell}>
            <MaterialCommunityIcons name="tractor" size={20} color={APP_LIME} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>Add Equipment or Land</Text>
            <Text style={styles.rowSub}>Publish a new tractor, drone, land, or service listing</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={APP_TEXT_MUTED} />
        </Pressable>

        <Text style={styles.sectionLabel}>App Mode</Text>
        <Pressable style={styles.switchCard} onPress={switchToFarmerApp} accessibilityRole="button">
          <View style={styles.switchIconWell}>
            <Ionicons name="home-outline" size={20} color={APP_TEXT_ON_LIME} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={styles.switchTitle}>Switch to CropVibe Farmer App</Text>
            <Text style={styles.switchSub}>Return to community reels, Plant Doctor, Weather & Rentals</Text>
          </View>
          <Ionicons name="arrow-forward" size={18} color={APP_LIME} />
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  body: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 36 },
  profileHero: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 16,
    marginBottom: 20
  },
  avatar: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  avatarText: { color: APP_TEXT_ON_LIME, fontSize: 20, fontWeight: "900" },
  heroCopy: { flex: 1, minWidth: 0 },
  heroTitle: { color: "#ffffff", fontSize: 20, fontWeight: "800" },
  heroMeta: { color: "#cbe0d2", fontSize: 12, marginTop: 2 },
  statusChip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 8,
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3
  },
  statusChipText: { color: APP_LIME, fontSize: 11, fontWeight: "800" },
  sectionLabel: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "700", marginBottom: 10, marginTop: 4 },
  rowCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#1B1F1B",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
    marginBottom: 10
  },
  rowIconWell: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  rowSub: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2 },
  switchCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#162A1B",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.35)",
    padding: 14
  },
  switchIconWell: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  switchTitle: { color: "#ffffff", fontSize: 15, fontWeight: "800" },
  switchSub: { color: "#cde0d4", fontSize: 12, marginTop: 2, lineHeight: 17 }
});
