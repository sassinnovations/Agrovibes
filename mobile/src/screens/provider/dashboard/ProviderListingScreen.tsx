import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useState } from "react";
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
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
import { formatProviderRate, providerCoverFor } from "./providerAssets";

function statusTone(status?: string) {
  const s = String(status || "").toLowerCase();
  if (s === "approved") {
    return { label: "LIVE", bg: "rgba(201, 255, 53, 0.16)", border: "rgba(201, 255, 53, 0.45)", text: APP_LIME };
  }
  if (s === "rejected") {
    return { label: "NEEDS FIX", bg: "rgba(239, 68, 68, 0.16)", border: "rgba(239, 68, 68, 0.45)", text: "#fca5a5" };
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
  const liveCount = listings.filter((row) => String(row.status || "").toLowerCase() === "approved").length;

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} tintColor={APP_LIME} />}
      >
        <LinearGradient
          colors={["#122B1A", "#1C4528", "#132219"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <View style={styles.topRow}>
            <View style={styles.topCopy}>
              <Text style={styles.kicker}>MY FLEET</Text>
              <Text style={styles.title}>Tractors, Tools &amp; Land</Text>
              <Text style={styles.sub}>
                {listings.length > 0
                  ? `${liveCount} live out of ${listings.length} added item${listings.length === 1 ? "" : "s"}`
                  : "List your tractors, pumps, land, or crew to start getting bookings."}
              </Text>
            </View>
            <Pressable style={styles.refreshBtn} onPress={() => void load()} disabled={refreshing} accessibilityLabel="Refresh listings">
              <Ionicons name="refresh" size={17} color={APP_LIME} />
            </Pressable>
          </View>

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
              <Ionicons name="add-circle" size={19} color={APP_TEXT_ON_LIME} />
              <Text style={styles.ctaText}>{canCreate ? "Add New Equipment or Land" : "Finish Setup to Add"}</Text>
            </Pressable>
          ) : null}
        </LinearGradient>

        {registrationStatus === "approved" && !bankReady ? (
          <View style={styles.pendingCard}>
            <Text style={styles.pendingTitle}>Add your bank account first</Text>
            <Text style={styles.pendingSub}>Link your bank account &amp; IFSC so rental money goes straight to you.</Text>
            <Pressable
              style={styles.bankBtn}
              onPress={() => navigation.navigate("ProviderBankDetails", { purpose: "payouts" })}
              accessibilityRole="button"
            >
              <Text style={styles.bankBtnText}>Link Bank Account</Text>
            </Pressable>
          </View>
        ) : null}

        {registrationStatus !== "approved" ? (
          <View style={styles.pendingCard}>
            <Text style={styles.pendingTitle}>
              {registrationStatus === "rejected"
                ? "Verification Needed"
                : registrationStatus === "pending"
                  ? "Verification Under Review"
                  : "Complete Registration"}
            </Text>
            <Text style={styles.pendingSub}>
              {registrationStatus === "rejected"
                ? "Please verify your Aadhaar / PAN details again."
                : "Admin approval is required before your items go live to farmers."}
            </Text>
          </View>
        ) : null}

        {bankReady && listings.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconCircle}>
              <MaterialCommunityIcons name="tractor" size={30} color={APP_LIME} />
            </View>
            <Text style={styles.emptyTitle}>No equipment listed yet</Text>
            <Text style={styles.emptySub}>Tap the green button above to add your first tractor, water pump, or farmland.</Text>
          </View>
        ) : null}

        {bankReady
          ? listings.map((listing) => {
              const tone = statusTone(listing.status);
              const rateText = formatProviderRate(listing.dailyRate, listing.rateUnit || "Day");
              return (
                <Pressable
                  key={listing.id}
                  style={styles.listingCard}
                  onPress={() =>
                    navigation.navigate("Rental", {
                      initialTab: "inventory",
                      navNonce: Date.now()
                    })
                  }
                >
                  <Image
                    source={providerCoverFor(listing.title, listing.category, listing.imageUri)}
                    style={styles.thumb}
                    resizeMode="cover"
                  />
                  <View style={styles.listingCopy}>
                    <View style={styles.listingHead}>
                      <Text style={styles.listingTitle} numberOfLines={1}>
                        {listing.title}
                      </Text>
                      <View style={[styles.badge, { backgroundColor: tone.bg, borderColor: tone.border }]}>
                        <Text style={[styles.badgeText, { color: tone.text }]}>{tone.label}</Text>
                      </View>
                    </View>
                    <Text style={styles.listingMeta} numberOfLines={1}>
                      {listing.category} · {listing.channel}
                    </Text>
                    <View style={styles.listingFoot}>
                      <Text style={styles.rateText}>{rateText}</Text>
                      <Text style={styles.manageLink}>Edit &amp; Manage →</Text>
                    </View>
                    <Text style={styles.listingStatus} numberOfLines={1}>
                      {listingStatusText(listing)}
                    </Text>
                  </View>
                </Pressable>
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
    paddingTop: 14,
    paddingBottom: 36,
    gap: 12
  },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 16,
    gap: 14
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12
  },
  topCopy: { flex: 1 },
  kicker: { color: APP_LIME, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  title: { color: "#ffffff", fontSize: 22, fontWeight: "800", marginTop: 2 },
  sub: { color: "#cfe0d5", fontSize: 13, marginTop: 4, lineHeight: 19 },
  refreshBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center"
  },
  pendingCard: {
    padding: 15,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.32)",
    backgroundColor: "#19261C"
  },
  pendingTitle: { color: APP_LIME, fontSize: 15, fontWeight: "800", marginBottom: 4 },
  pendingSub: { color: "#d5e4da", fontSize: 13, lineHeight: 19 },
  bankBtn: {
    alignSelf: "flex-start",
    marginTop: 12,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9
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
    paddingVertical: 12
  },
  ctaText: { color: APP_TEXT_ON_LIME, fontSize: 14, fontWeight: "800" },
  emptyCard: {
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 26,
    alignItems: "center",
    gap: 10
  },
  emptyIconCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  emptyTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800" },
  emptySub: { color: APP_TEXT_MUTED, fontSize: 13, textAlign: "center", lineHeight: 19 },
  listingCard: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 12,
    alignItems: "center"
  },
  thumb: {
    width: 78,
    height: 78,
    borderRadius: 14,
    backgroundColor: "#141814"
  },
  listingCopy: { flex: 1, minWidth: 0, gap: 4 },
  listingHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  listingTitle: { flex: 1, color: APP_TEXT, fontSize: 16, fontWeight: "800" },
  listingMeta: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600" },
  listingFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2
  },
  rateText: { color: APP_LIME, fontSize: 13, fontWeight: "800" },
  manageLink: { color: "#cfe0d5", fontSize: 11, fontWeight: "700" },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  badgeText: { fontSize: 10, fontWeight: "800" },
  listingStatus: { color: APP_TEXT_MUTED, fontSize: 11, fontWeight: "600" }
});
