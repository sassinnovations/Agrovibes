import React, { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { ProviderChromeHeader } from "./ProviderChrome";
import { useAuth } from "../../../auth/AuthContext";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED } from "../../../theme/appColors";
import {
  getProviderListings,
  getProviderRegistrationDraft,
  listingStatusText,
  uploadLocalListings,
  syncProviderRegistrationFromApi,
  type ProviderApprovalStatus,
  type ProviderListingRecord
} from "../../../services/providerWorkflow";

const BG = "#303132";
const CARD = "#373838";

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
      const [synced, draft] = await Promise.all([
        syncProviderRegistrationFromApi(token),
        getProviderRegistrationDraft()
      ]);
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
  }, [navigation, token]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      <Pressable style={styles.refreshBtn} onPress={() => void load()} disabled={refreshing}>
        <Text style={styles.refreshText}>{refreshing ? "Refreshing…" : "Refresh status"}</Text>
      </Pressable>
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} tintColor={APP_LIME} />}
      >
        <Text style={styles.title}>Your listings</Text>
        <Text style={styles.sub}>Create a rental, service, store, or educator listing.</Text>
        {registrationStatus === "approved" && !bankReady ? (
          <View style={styles.pendingCard}>
            <Text style={styles.pendingTitle}>Add bank details first</Text>
            <Text style={styles.pendingSub}>Listings stay closed until the bank account is saved.</Text>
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
        {bankReady
          ? listings.map((listing) => (
              <View key={listing.id} style={styles.listingCard}>
                <Text style={styles.listingTitle}>{listing.title}</Text>
                <Text style={styles.listingMeta}>
                  {listing.category} · {listing.channel}
                </Text>
                <Text style={styles.listingStatus}>{listingStatusText(listing)}</Text>
              </View>
            ))
          : null}
        {registrationStatus !== "approved" || bankReady ? (
        <Pressable
          style={styles.cta}
          onPress={() => {
            if (registrationStatus === "approved" && bankReady) {
              navigation.navigate("ProviderNewListing");
              return;
            }
            navigation.navigate("Overview");
          }}
          accessibilityRole="button"
        >
          <Ionicons name="add" size={22} color="#000" />
          <Text style={styles.ctaText}>New Listing</Text>
        </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BG },
  refreshBtn: { alignSelf: "flex-end", marginRight: 16, marginTop: 8, paddingVertical: 6, paddingHorizontal: 10 },
  refreshText: { color: APP_LIME, fontSize: 13, fontWeight: "700" },
  body: {
    alignItems: "center",
    paddingHorizontal: 28,
    paddingTop: 28,
    paddingBottom: 32
  },
  title: { color: APP_LIME, fontSize: 22, fontWeight: "800" },
  sub: {
    color: APP_TEXT_MUTED,
    fontSize: 13,
    textAlign: "center",
    marginTop: 8,
    marginBottom: 20,
    lineHeight: 18
  },
  pendingCard: {
    width: "100%",
    maxWidth: 398,
    marginBottom: 14,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.35)",
    backgroundColor: "rgba(0,0,0,0.25)"
  },
  pendingTitle: { color: APP_LIME, fontSize: 13, fontWeight: "700", marginBottom: 4 },
  pendingSub: { color: APP_TEXT_MUTED, fontSize: 12, lineHeight: 17 },
  bankBtn: {
    alignSelf: "flex-start",
    marginTop: 12,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8
  },
  bankBtnText: { color: "#1a1a1a", fontSize: 13, fontWeight: "800" },
  listingCard: {
    width: "100%",
    maxWidth: 398,
    backgroundColor: CARD,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12
  },
  listingTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800" },
  listingMeta: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 4 },
  listingStatus: { color: APP_LIME, fontSize: 12, fontWeight: "700", marginTop: 8 },
  cta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: APP_LIME,
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 12
  },
  ctaText: { color: "#000", fontSize: 15, fontWeight: "800" }
});
