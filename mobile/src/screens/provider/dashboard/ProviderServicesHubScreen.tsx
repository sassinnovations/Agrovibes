import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../../../auth/AuthContext";
import {
  getProviderListings,
  listingStatusText,
  uploadLocalListings,
  type ProviderListingRecord
} from "../../../services/providerWorkflow";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../../theme/appColors";
import { ProviderChromeHeader } from "./ProviderChrome";
import { formatProviderRate, providerCoverFor } from "./providerAssets";

const SERVICE_IDEAS = [
  { title: "Drone Spraying", sub: "Crop spraying per acre", icon: "airplane-outline" as const },
  { title: "Soil Testing", sub: "Field sample & lab help", icon: "flask-outline" as const },
  { title: "Tractor Operator", sub: "Skilled driver on rent", icon: "person-outline" as const },
  { title: "Farm Workers", sub: "Harvest & planting crew", icon: "people-outline" as const }
];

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
        <LinearGradient
          colors={["#122B1A", "#1C4528", "#132219"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <Text style={styles.kicker}>FARM SERVICES</Text>
          <Text style={styles.pageTitle}>Offer Field Services</Text>
          <Text style={styles.pageSub}>Drone spraying, soil testing, operators &amp; farm labour for nearby farmers.</Text>
          <Pressable
            style={styles.addPill}
            onPress={() => navigation.navigate("ProviderNewListing")}
            accessibilityRole="button"
          >
            <Ionicons name="add-circle" size={18} color={APP_TEXT_ON_LIME} />
            <Text style={styles.addPillText}>Add a Service</Text>
          </Pressable>
        </LinearGradient>

        {listings.length === 0 ? (
          <>
            <Text style={styles.sectionLabel}>Popular Services Farmers Book</Text>
            <View style={styles.ideasGrid}>
              {SERVICE_IDEAS.map((idea) => (
                <Pressable
                  key={idea.title}
                  style={styles.ideaCard}
                  onPress={() => navigation.navigate("ProviderNewListing")}
                >
                  <View style={styles.ideaIconWell}>
                    <Ionicons name={idea.icon} size={20} color={APP_LIME} />
                  </View>
                  <Text style={styles.ideaTitle}>{idea.title}</Text>
                  <Text style={styles.ideaSub}>{idea.sub}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          listings.map((listing) => (
            <Pressable
              key={listing.id}
              style={styles.card}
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
              <View style={styles.cardCopy}>
                <Text style={styles.title} numberOfLines={1}>{listing.title}</Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {listing.category} · {formatProviderRate(listing.dailyRate, listing.rateUnit || "Service")}
                </Text>
                <Text style={styles.status} numberOfLines={1}>{listingStatusText(listing)}</Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={20} color={APP_TEXT_MUTED} />
            </Pressable>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  list: { padding: 16, paddingBottom: 36, gap: 12 },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 16,
    gap: 8
  },
  kicker: { color: APP_LIME, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  pageTitle: { color: "#ffffff", fontSize: 22, fontWeight: "800" },
  pageSub: { color: "#cfe0d5", fontSize: 13, lineHeight: 19 },
  addPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginTop: 6,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10
  },
  addPillText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  sectionLabel: { color: APP_TEXT, fontSize: 15, fontWeight: "800", marginTop: 4 },
  ideasGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10
  },
  ideaCard: {
    width: "48.4%",
    flexGrow: 1,
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
    gap: 6
  },
  ideaIconWell: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4
  },
  ideaTitle: { color: APP_TEXT, fontSize: 14, fontWeight: "800" },
  ideaSub: { color: APP_TEXT_MUTED, fontSize: 12 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 12
  },
  thumb: {
    width: 68,
    height: 68,
    borderRadius: 14,
    backgroundColor: "#141814"
  },
  cardCopy: { flex: 1, minWidth: 0, gap: 3 },
  title: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  meta: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600" },
  status: { color: APP_LIME, fontSize: 12, fontWeight: "700", marginTop: 2 }
});
