import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../../../auth/AuthContext";
import { navigateToHome } from "../../../navigation/navigationRef";
import { fetchProviderBookings } from "../../../services/api";
import {
  getProviderBookings,
  getProviderListings,
  getProviderRegistrationDraft,
  syncProviderRegistrationFromApi,
  uploadLocalListings,
  type ProviderApprovalStatus,
  type ProviderRegistrationDraft
} from "../../../services/providerWorkflow";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../../theme/appColors";
import { ProviderChromeHeader } from "./ProviderChrome";

type Step = {
  title: string;
  detail: string;
  done: boolean;
  action?: () => void;
};

type KpiSummary = {
  activeListings: number;
  totalListings: number;
  pendingBookings: number;
  approvedBookings: number;
  estimatedRevenue: number;
};

function formatInr(amount: number) {
  return `\u20B9${Math.round(amount).toLocaleString("en-IN")}`;
}

export function ProviderOverviewScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<any>>();
  const { token, user } = useAuth();
  const [status, setStatus] = useState<ProviderApprovalStatus>("not_submitted");
  const [draft, setDraft] = useState<ProviderRegistrationDraft | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [kpi, setKpi] = useState<KpiSummary>({
    activeListings: 0,
    totalListings: 0,
    pendingBookings: 0,
    approvedBookings: 0,
    estimatedRevenue: 0
  });

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const nextStatus = await syncProviderRegistrationFromApi(token);
      const [nextDraft, listings, remoteBookings, localBookings] = await Promise.all([
        getProviderRegistrationDraft(),
        uploadLocalListings(token).catch(() => getProviderListings()),
        token ? fetchProviderBookings(token).catch(() => ({ bookings: [] })) : Promise.resolve({ bookings: [] }),
        getProviderBookings().catch(() => [])
      ]);

      const approvedListings = listings.filter((row) => String(row.status || "").toLowerCase() === "approved");
      const allRemote = remoteBookings.bookings || [];
      const seenKeys = new Set<string>();
      let pendingCount = 0;
      let approvedCount = 0;
      let revenue = 0;

      for (const b of allRemote) {
        seenKeys.add(`${String(b.title || "").trim().toLowerCase()}|${String(b.date || "").trim()}`);
        const st = String(b.status || "pending").toLowerCase();
        const amt = Number(String(b.amount ?? "").replace(/[^0-9.]/g, "")) || 0;
        if (st === "approved" || st === "confirmed" || st === "completed" || st === "payment_pending") {
          approvedCount += 1;
          revenue += amt;
        } else if (st === "pending" || st === "held") {
          pendingCount += 1;
        }
      }
      for (const lb of localBookings) {
        const key = `${String(lb.listingTitle || "").trim().toLowerCase()}|${String(lb.bookingDate || "").trim()}`;
        if (!seenKeys.has(key)) pendingCount += 1;
      }

      setStatus(nextStatus);
      setDraft(nextDraft);
      setKpi({
        activeListings: approvedListings.length,
        totalListings: listings.length,
        pendingBookings: pendingCount,
        approvedBookings: approvedCount,
        estimatedRevenue: revenue
      });
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const businessReady = draft?.registrationType !== "business" || Boolean(draft?.panMatched || draft?.gstNumber);
  const approved = status === "approved";
  const bankReady = Boolean(draft?.bankVerified);
  const bookingsOn = approved && bankReady && kpi.activeListings > 0;

  const openRegistration = () => {
    if (!draft?.phoneOtpVerified) {
      navigation.navigate("ProviderPersonalDetails", {
        track: draft?.track || "rental",
        registrationType: draft?.registrationType || "individual"
      });
      return;
    }
    if (!draft?.digilockerVerified) {
      navigation.navigate("ProviderKycVerification", {
        track: draft.track,
        registrationType: draft.registrationType
      });
      return;
    }
    if (draft.registrationType === "business" && !businessReady) {
      navigation.navigate("ProviderPanVerification", { track: draft.track, registrationType: "business" });
      return;
    }
    navigation.navigate("ProviderVerification", { track: draft.track, registrationType: draft.registrationType });
  };

  const steps: Step[] = [
    {
      title: "Partner Verification (KYC)",
      detail: "Individual / Business, DigiLocker Aadhaar, and admin approval.",
      done: approved,
      action: approved ? undefined : openRegistration
    },
    {
      title: "Payout Bank Account",
      detail: bankReady
        ? "Verified bank account linked for rental & service earnings."
        : "Add your bank account number & IFSC to unlock listings.",
      done: bankReady,
      action: !approved || bankReady ? undefined : () => navigation.navigate("ProviderBankDetails", { purpose: "payouts" })
    },
    {
      title: "Add Fleet & Asset Listings",
      detail: kpi.totalListings > 0
        ? `${kpi.activeListings} live of ${kpi.totalListings} submitted listings.`
        : "List tractors, harvesters, drones, farmland, or storage.",
      done: kpi.activeListings > 0,
      action: approved && bankReady ? () => navigation.navigate("ProviderNewListing") : undefined
    },
    {
      title: "Live Online Bookings",
      detail: bookingsOn
        ? "Your approved assets are live and accepting farmer bookings."
        : "Activates automatically once bank & first listing are approved.",
      done: bookingsOn
    }
  ];

  const partnerName = draft?.businessName?.trim() || draft?.fullName?.trim() || user?.fullName?.trim() || "Partner";
  const statusBadge =
    status === "approved"
      ? { label: "VERIFIED PARTNER", bg: "rgba(201, 255, 53, 0.16)", border: "rgba(201, 255, 53, 0.45)", text: APP_LIME }
      : status === "pending"
        ? { label: "KYC UNDER REVIEW", bg: "rgba(250, 204, 21, 0.16)", border: "rgba(250, 204, 21, 0.45)", text: "#fde047" }
        : { label: "SETUP REQUIRED", bg: "rgba(248, 113, 113, 0.16)", border: "rgba(248, 113, 113, 0.45)", text: "#fca5a5" };

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} tintColor={APP_LIME} />}
      >
        <LinearGradient
          colors={["#122B1A", "#193F25", "#111A14"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <View style={styles.heroTopRow}>
            <View style={[styles.badgePill, { backgroundColor: statusBadge.bg, borderColor: statusBadge.border }]}>
              <Ionicons
                name={approved ? "shield-checkmark" : "time-outline"}
                size={12}
                color={statusBadge.text}
              />
              <Text style={[styles.badgeText, { color: statusBadge.text }]}>{statusBadge.label}</Text>
            </View>
            <Pressable
              style={styles.refreshChip}
              onPress={() => void load()}
              disabled={refreshing}
              accessibilityLabel="Refresh dashboard"
            >
              <Ionicons name="refresh" size={14} color={APP_LIME} />
            </Pressable>
          </View>

          <Text style={styles.heroKicker}>Partner Console</Text>
          <Text style={styles.heroName} numberOfLines={1}>
            {partnerName}
          </Text>
          <Text style={styles.heroSub}>
            {approved
              ? "Monitor your fleet utilization, approve customer bookings, and track payouts."
              : status === "pending"
                ? "Your KYC is being reviewed. You can return to the Farmer Feed anytime."
                : "Complete registration and bank verification to start renting out your equipment."}
          </Text>

          <View style={styles.heroBtnRow}>
            <Pressable
              style={styles.heroPrimaryBtn}
              onPress={() => {
                if (approved && bankReady) {
                  navigation.navigate("ProviderNewListing");
                  return;
                }
                if (!approved) {
                  openRegistration();
                  return;
                }
                navigation.navigate("ProviderBankDetails", { purpose: "payouts" });
              }}
            >
              <Ionicons name={approved && bankReady ? "add-circle" : "arrow-forward-circle"} size={18} color={APP_TEXT_ON_LIME} />
              <Text style={styles.heroPrimaryText}>
                {approved && bankReady ? "Add New Listing" : !approved ? "View Setup" : "Link Bank Account"}
              </Text>
            </Pressable>
            {!approved ? (
              <Pressable style={styles.heroSecondaryBtn} onPress={navigateToHome}>
                <Text style={styles.heroSecondaryText}>Back to Feed</Text>
              </Pressable>
            ) : null}
          </View>
        </LinearGradient>

        <View style={styles.kpiGrid}>
          <Pressable style={styles.kpiCard} onPress={() => navigation.navigate("Listing")}>
            <View style={styles.kpiIconWell}>
              <MaterialCommunityIcons name="tractor" size={20} color={APP_LIME} />
            </View>
            <Text style={styles.kpiValue}>
              {kpi.activeListings}
              <Text style={styles.kpiTotal}>/{kpi.totalListings}</Text>
            </Text>
            <Text style={styles.kpiLabel}>Active Assets</Text>
          </Pressable>

          <Pressable
            style={[styles.kpiCard, kpi.pendingBookings > 0 ? styles.kpiCardAlert : null]}
            onPress={() =>
              navigation.navigate("Rental", {
                initialTab: "bookings",
                bookingStatus: "Pending",
                navNonce: Date.now()
              })
            }
          >
            <View style={styles.kpiIconWell}>
              <Ionicons name="notifications-circle-outline" size={20} color={kpi.pendingBookings > 0 ? "#fde047" : APP_LIME} />
            </View>
            <Text style={[styles.kpiValue, kpi.pendingBookings > 0 ? { color: "#fde047" } : null]}>
              {kpi.pendingBookings}
            </Text>
            <Text style={styles.kpiLabel}>Pending Requests</Text>
          </Pressable>

          <Pressable
            style={styles.kpiCard}
            onPress={() =>
              navigation.navigate("Rental", {
                initialTab: "bookings",
                bookingStatus: "Confirmed",
                navNonce: Date.now()
              })
            }
          >
            <View style={styles.kpiIconWell}>
              <Ionicons name="calendar-outline" size={19} color={APP_LIME} />
            </View>
            <Text style={styles.kpiValue}>{kpi.approvedBookings}</Text>
            <Text style={styles.kpiLabel}>Confirmed Bookings</Text>
          </Pressable>

          <Pressable
            style={styles.kpiCard}
            onPress={() =>
              navigation.navigate("Rental", {
                initialTab: "payments",
                navNonce: Date.now()
              })
            }
          >
            <View style={styles.kpiIconWell}>
              <Ionicons name="wallet-outline" size={19} color={APP_LIME} />
            </View>
            <Text style={[styles.kpiValue, { color: APP_LIME }]} numberOfLines={1}>
              {formatInr(kpi.estimatedRevenue)}
            </Text>
            <Text style={styles.kpiLabel}>Booking Revenue</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>Quick Actions</Text>
        <View style={styles.actionsRow}>
          <Pressable
            style={styles.quickActionCard}
            onPress={() => (approved && bankReady ? navigation.navigate("ProviderNewListing") : navigation.navigate("Listing"))}
          >
            <Ionicons name="add-outline" size={20} color={APP_LIME} />
            <Text style={styles.quickActionText}>Add Asset</Text>
          </Pressable>
          <Pressable
            style={styles.quickActionCard}
            onPress={() =>
              navigation.navigate("Rental", {
                initialTab: "bookings",
                bookingStatus: "All",
                navNonce: Date.now()
              })
            }
          >
            <Ionicons name="layers-outline" size={19} color={APP_LIME} />
            <Text style={styles.quickActionText}>Fleet &amp; Orders</Text>
          </Pressable>
          <Pressable
            style={styles.quickActionCard}
            onPress={() => navigation.navigate(bankReady ? "ProviderPayouts" : "ProviderBankDetails", { purpose: "payouts" })}
          >
            <Ionicons name="card-outline" size={19} color={APP_LIME} />
            <Text style={styles.quickActionText}>Payouts</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>Account Readiness</Text>
        {steps.map((step, index) => {
          const locked = steps.slice(0, index).some((item) => !item.done);
          const actionable = !locked && Boolean(step.action);
          return (
            <Pressable
              key={step.title}
              style={[styles.stepCard, step.done ? styles.stepCardDone : null]}
              disabled={locked || !step.action}
              onPress={step.action}
            >
              <View style={[styles.stepIconWrap, step.done ? styles.stepIconWrapDone : null]}>
                <Ionicons
                  name={!locked && step.done ? "checkmark-circle" : locked ? "lock-closed-outline" : "ellipse-outline"}
                  size={20}
                  color={!locked && step.done ? APP_LIME : APP_TEXT_MUTED}
                />
              </View>
              <View style={styles.copy}>
                <Text style={styles.cardTitle}>{step.title}</Text>
                <Text style={styles.cardDetail}>{locked ? "Complete the previous step first." : step.detail}</Text>
              </View>
              {actionable ? <Ionicons name="chevron-forward" size={18} color={APP_LIME} /> : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  body: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 36 },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 18,
    marginBottom: 16
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12
  },
  badgePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  badgeText: { fontSize: 10, fontWeight: "800", letterSpacing: 0.5 },
  refreshChip: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  heroKicker: { color: "#b7d4c0", fontSize: 12, fontWeight: "700" },
  heroName: { color: "#ffffff", fontSize: 24, fontWeight: "800", marginTop: 2 },
  heroSub: { color: "#d1e2d7", fontSize: 13, lineHeight: 19, marginTop: 6 },
  heroBtnRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 16 },
  heroPrimaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10
  },
  heroPrimaryText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  heroSecondaryBtn: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  heroSecondaryText: { color: APP_TEXT, fontSize: 13, fontWeight: "700" },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 20
  },
  kpiCard: {
    width: "48.4%",
    flexGrow: 1,
    backgroundColor: "#1B1F1B",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14
  },
  kpiCardAlert: {
    borderColor: "rgba(253, 224, 71, 0.35)"
  },
  kpiIconWell: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10
  },
  kpiValue: { color: "#ffffff", fontSize: 22, fontWeight: "800" },
  kpiTotal: { color: APP_TEXT_MUTED, fontSize: 14, fontWeight: "700" },
  kpiLabel: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600", marginTop: 3 },
  sectionTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800", marginBottom: 10 },
  actionsRow: { flexDirection: "row", gap: 10, marginBottom: 22 },
  quickActionCard: {
    flex: 1,
    backgroundColor: "#1B1F1B",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
    gap: 6
  },
  quickActionText: { color: APP_TEXT, fontSize: 12, fontWeight: "700", textAlign: "center" },
  stepCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 16,
    padding: 14,
    marginBottom: 10
  },
  stepCardDone: {
    borderColor: "rgba(201, 255, 53, 0.22)"
  },
  stepIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.06)",
    alignItems: "center",
    justifyContent: "center"
  },
  stepIconWrapDone: {
    backgroundColor: "rgba(201, 255, 53, 0.14)"
  },
  copy: { flex: 1 },
  cardTitle: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  cardDetail: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 3, lineHeight: 17 }
});
