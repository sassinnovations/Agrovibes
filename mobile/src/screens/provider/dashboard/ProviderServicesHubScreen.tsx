import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../../../auth/AuthContext";
import {
  getProviderListings,
  listingStatusText,
  uploadLocalListings,
  type ProviderListingRecord
} from "../../../services/providerWorkflow";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../../theme/appColors";
import { ProviderChromeHeader } from "./ProviderChrome";

export function ProviderServicesHubScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<any>>();
  const { token } = useAuth();
  const [listings, setListings] = useState<ProviderListingRecord[]>([]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const load = async () => {
        const rows = await uploadLocalListings(token).catch(() => getProviderListings());
        if (!active) return;
        setListings(rows.filter((row) => row.channel === "Services"));
      };
      void load();
      return () => {
        active = false;
      };
    }, [token])
  );

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
        <View style={styles.headerRow}>
          <View style={styles.headerCopy}>
            <Text style={styles.pageTitle}>Agri Services</Text>
            <Text style={styles.pageSub}>Drone spraying, soil testing, consultancy & field repairs.</Text>
          </View>
          <Pressable
            style={styles.addPill}
            onPress={() => navigation.navigate("ProviderNewListing")}
            accessibilityRole="button"
          >
            <Ionicons name="add" size={16} color={APP_TEXT_ON_LIME} />
            <Text style={styles.addPillText}>Add</Text>
          </Pressable>
        </View>

        {listings.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconWell}>
              <Ionicons name="build-outline" size={26} color={APP_LIME} />
            </View>
            <Text style={styles.emptyTitle}>No service listings yet</Text>
            <Text style={styles.emptySub}>
              Offer drone spraying, soil testing, irrigation setup, or mechanic services to farmers nearby.
            </Text>
            <Pressable
              style={styles.emptyBtn}
              onPress={() => navigation.navigate("ProviderNewListing")}
              accessibilityRole="button"
            >
              <Text style={styles.emptyBtnText}>Create Service Listing</Text>
            </Pressable>
          </View>
        ) : (
          listings.map((listing) => (
            <View key={listing.id} style={styles.card}>
              <View style={styles.cardHead}>
                <View style={styles.iconWell}>
                  <Ionicons name="build-outline" size={18} color={APP_LIME} />
                </View>
                <View style={styles.cardCopy}>
                  <Text style={styles.title}>{listing.title}</Text>
                  <Text style={styles.meta}>{listing.category}</Text>
                </View>
              </View>
              <Text style={styles.status}>{listingStatusText(listing)}</Text>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  list: { padding: 16, paddingBottom: 36, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 4 },
  headerCopy: { flex: 1 },
  pageTitle: { color: "#ffffff", fontSize: 24, fontWeight: "800" },
  pageSub: { color: APP_TEXT_MUTED, fontSize: 13, marginTop: 3, lineHeight: 18 },
  addPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  addPillText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  emptyCard: {
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 24,
    alignItems: "center"
  },
  emptyIconWell: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12
  },
  emptyTitle: { color: APP_TEXT, fontSize: 17, fontWeight: "800" },
  emptySub: { color: APP_TEXT_MUTED, fontSize: 13, textAlign: "center", marginTop: 6, lineHeight: 19 },
  emptyBtn: {
    marginTop: 16,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10
  },
  emptyBtnText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  card: {
    backgroundColor: "#1B1F1B",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14
  },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconWell: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  cardCopy: { flex: 1 },
  title: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  meta: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2 },
  status: { color: APP_LIME, fontSize: 12, fontWeight: "700", marginTop: 10 }
});
