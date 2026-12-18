import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import React, { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../../../auth/AuthContext";
import {
  getProviderListings,
  getProviderRegistrationDraft,
  listingStatusText,
  syncProviderRegistrationFromApi,
  uploadLocalListings,
  type ProviderApprovalStatus,
  type ProviderListingRecord
} from "../../../services/providerWorkflow";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../../theme/appColors";
import { ProviderChromeHeader } from "./ProviderChrome";

function statusTone(status?: string) {
  const s = String(status || "").toLowerCase();
  if (s === "approved") {
    return { label: "LIVE", bg: "rgba(34, 197, 94, 0.16)", border: "rgba(34, 197, 94, 0.45)", text: "#86efac" };
  }
  if (s === "rejected") {
    return { label: "REJECTED", bg: "rgba(239, 68, 68, 0.16)", border: "rgba(239, 68, 68, 0.45)", text: "#fca5a5" };
  }
  return { label: "IN REVIEW", bg: "rgba(250, 204, 21, 0.16)", border: "rgba(250, 204, 21, 0.45)", text: "#fde047" };
}

export function ProviderListingScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<any>>();
  const { token } = useAuth();
  const [registrationStatus, setRegistrationStatus] = useState<ProviderApprovalStatus>("not_submitted");
  const [bankReady, setBankReady] = useState(false);
  const [listings, setListings] = useState<ProviderListingRecord[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const synced = await syncProviderRegistrationFromApi(token);
      const draft = await getProviderRegistrationDraft();
      const hasBank = Boolean(draft?.bankVerified);
      setRegistrationStatus(synced);
      setBankReady(hasBank);
      if (synced === "approved" && !hasBank) {
        setListings([]);
        return;
      }
      const nextListings = await uploadLocalListings(token).catch(() => getProviderListings());
      setListings(nextListings);
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const canCreate = registrationStatus === "approved" && bankReady;

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} tintColor={APP_LIME} />}
      >
        <View style={styles.topRow}>
          <View style={styles.topCopy}>
            <Text style={styles.title}>Asset Portfolio</Text>
            <Text style={styles.sub}>Publish tractors, drones, farmland, storage & services.</Text>
          </View>
          <Pressable style={styles.refreshBtn} onPress={() => void load()} disabled={refreshing} accessibilityLabel="Refresh listings">
            <Ionicons name="refresh" size={18} color={APP_LIME} />
          </Pressable>
        </View>

        {registrationStatus === "approved" && !bankReady ? (
          <View style={styles.pendingCard}>
            <Text style={styles.pendingTitle}>Link your bank account first</Text>
            <Text style={styles.pendingSub}>Add your payout bank account to unlock new equipment and land listings.</Text>
            <Pressable
              style={styles.bankBtn}
              onPress={() => navigation.navigate("ProviderBankDetails", { purpose: "payouts" })}
              accessibilityRole="button"
            >
              <Text style={styles.bankBtnText}>Add Bank Account</Text>
            </Pressable>
          </View>
        ) : null}

        {registrationStatus !== "approved" ? (
          <View style={styles.pendingCard}>
            <Text style={styles.pendingTitle}>
              {registrationStatus === "rejected"
                ? "Registration Rejected"
                : registrationStatus === "pending"
                  ? "Registration Approval Pending"
                  : "Complete Registration"}
            </Text>
            <Text style={styles.pendingSub}>
              {registrationStatus === "rejected"
                ? "Admin rejected your KYC. Verify Aadhaar again. A business also needs PAN or GST."
                : "Admin review is required before your listings go live to customers."}
            </Text>
          </View>
        ) : null}

        {registrationStatus !== "approved" || bankReady ? (
          <Pressable
            style={styles.cta}
            onPress={() => {
              if (canCreate) {
                navigation.navigate("ProviderNewListing");
                return;
              }
              navigation.navigate("Overview");
            }}
            accessibilityRole="button"
          >
            <Ionicons name="add-circle" size={20} color={APP_TEXT_ON_LIME} />
            <Text style={styles.ctaText}>Add New Listing</Text>
          </Pressable>
        ) : null}

        {bankReady && listings.length === 0 ? (
          <View style={styles.emptyCard}>
            <MaterialCommunityIcons name="tractor" size={28} color={APP_LIME} />
            <Text style={styles.emptyTitle}>No listings yet</Text>
            <Text style={styles.emptySub}>Tap "Add New Listing" above to list your first equipment, land, or service.</Text>
          </View>
        ) : null}

        {bankReady
          ? listings.map((listing) => {
              const tone = statusTone(listing.status);
              return (
                <View key={listing.id} style={styles.listingCard}>
                  <View style={styles.listingHead}>
                    <View style={styles.listingIconWell}>
                      <MaterialCommunityIcons name="tractor" size={20} color={APP_LIME} />
                    </View>
                    <View style={styles.listingCopy}>
                      <Text style={styles.listingTitle} numberOfLines={1}>
                        {listing.title}
                      </Text>
                      <Text style={styles.listingMeta} numberOfLines={1}>
                        {listing.category} · {listing.channel}
                        {listing.dailyRate ? ` · ₹${Math.round(listing.dailyRate).toLocaleString("en-IN")}/${listing.rateUnit || "Day"}` : ""}
                      </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: tone.bg, borderColor: tone.border }]}>
                      <Text style={[styles.badgeText, { color: tone.text }]}>{tone.label}</Text>
                    </View>
                  </View>
                  <Text style={styles.listingStatus}>{listingStatusText(listing)}</Text>
                </View>
              );
            })
          : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  body: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 36
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 16
  },
  topCopy: { flex: 1 },
  title: { color: "#ffffff", fontSize: 24, fontWeight: "800" },
  sub: { color: APP_TEXT_MUTED, fontSize: 13, marginTop: 4, lineHeight: 18 },
  refreshBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  pendingCard: {
    marginBottom: 14,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.35)",
    backgroundColor: "#19261C"
  },
  pendingTitle: { color: APP_LIME, fontSize: 14, fontWeight: "800", marginBottom: 4 },
  pendingSub: { color: "#d5e4da", fontSize: 12, lineHeight: 18 },
  bankBtn: {
    alignSelf: "flex-start",
    marginTop: 12,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8
  },
  bankBtnText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  cta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 13,
    marginBottom: 16
  },
  ctaText: { color: APP_TEXT_ON_LIME, fontSize: 14, fontWeight: "800" },
  emptyCard: {
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 24,
    alignItems: "center",
    gap: 8
  },
  emptyTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800" },
  emptySub: { color: APP_TEXT_MUTED, fontSize: 13, textAlign: "center", lineHeight: 19 },
  listingCard: {
    backgroundColor: "#1B1F1B",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
    marginBottom: 12
  },
  listingHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  listingIconWell: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  listingCopy: { flex: 1, minWidth: 0 },
  listingTitle: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  listingMeta: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 3 },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  badgeText: { fontSize: 10, fontWeight: "800" },
  listingStatus: { color: APP_LIME, fontSize: 12, fontWeight: "700", marginTop: 10 }
});
