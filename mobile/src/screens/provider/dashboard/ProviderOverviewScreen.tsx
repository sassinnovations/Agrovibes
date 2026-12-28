import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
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
  const [initialLoading, setInitialLoading] = useState(true);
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
      setInitialLoading(false);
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
      title: "1. Identity Verification",
      detail: "Verify Aadhaar details and wait for admin approval.",
      done: approved,
      action: approved ? undefined : openRegistration
    },
    {
      title: "2. Link Bank Account",
      detail: bankReady
        ? "Bank account verified for receiving rental money."
        : "Add your bank account & IFSC code to receive money.",
      done: bankReady,
      action: !approved || bankReady ? undefined : () => navigation.navigate("ProviderBankDetails", { purpose: "payouts" })
    },
    {
      title: "3. Add Your First Equipment",
      detail: kpi.totalListings > 0
        ? `${kpi.activeListings} live of ${kpi.totalListings} added items.`
        : "Add tractors, water pumps, drivers, land, or storage.",
      done: kpi.activeListings > 0,
      action: approved && bankReady ? () => navigation.navigate("ProviderNewListing") : undefined
    }
  ];

  const partnerName = draft?.businessName?.trim() || draft?.fullName?.trim() || user?.fullName?.trim() || "Farmer";
  const statusBadge =
    status === "approved"
      ? { label: "VERIFIED OWNER", bg: "rgba(201, 255, 53, 0.16)", border: "rgba(201, 255, 53, 0.45)", text: APP_LIME }
      : status === "pending"
        ? { label: "UNDER REVIEW", bg: "rgba(250, 204, 21, 0.16)", border: "rgba(250, 204, 21, 0.45)", text: "#fde047" }
        : { label: "SETUP NEEDED", bg: "rgba(248, 113, 113, 0.16)", border: "rgba(248, 113, 113, 0.45)", text: "#fca5a5" };

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      {initialLoading ? (
        <View style={styles.loadingState}>
          <ActivityIndicator size="large" color={APP_LIME} />
          <Text style={styles.loadingText}>Loading your provider dashboard...</Text>
        </View>
      ) : (
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} tintColor={APP_LIME} />}
      >
        <LinearGradient
          colors={["#122B1A", "#1C4528", "#121D15"]}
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
              style={styles.refreshBtn}
              onPress={() => void load()}
              disabled={refreshing}
              accessibilityLabel="Refresh dashboard"
            >
              <Ionicons name="refresh" size={16} color={APP_LIME} />
            </Pressable>
          </View>

          <Text style={styles.heroGreeting} numberOfLines={1}>
            Namaste, {partnerName}
          </Text>
          <Text style={styles.heroSub}>
            {bookingsOn
              ? "Your equipment is live. Farmers can book anytime."
              : approved
                ? "Add your bank details and first listing to receive farmer bookings."
                : status === "pending"
                  ? "Your documents are being checked. We will notify you soon."
                  : "Finish quick verification below to rent out your tractors and tools."}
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
                {approved && bankReady ? "Add Tractor, Tool or Land" : !approved ? "Finish Setup" : "Add Bank Account"}
              </Text>
            </Pressable>
            {!approved ? (
              <Pressable style={styles.heroSecondaryBtn} onPress={navigateToHome}>
                <Text style={styles.heroSecondaryText}>Farmer App</Text>
              </Pressable>
            ) : null}
          </View>
        </LinearGradient>

        {kpi.pendingBookings > 0 ? (
          <Pressable
            style={styles.alertBanner}
            onPress={() =>
              navigation.navigate("Rental", {
                initialTab: "bookings",
                bookingStatus: "Pending",
                navNonce: Date.now()
              })
            }
          >
            <View style={styles.alertIconWell}>
              <Ionicons name="notifications" size={20} color="#121412" />
            </View>
            <View style={styles.alertCopy}>
              <Text style={styles.alertTitle}>
                {kpi.pendingBookings} New Booking Request{kpi.pendingBookings === 1 ? "" : "s"}
              </Text>
              <Text style={styles.alertSub}>Tap here to approve or reject farmer orders</Text>
            </View>
            <View style={styles.alertActionPill}>
              <Text style={styles.alertActionText}>Open</Text>
              <Ionicons name="chevron-forward" size={14} color={APP_TEXT_ON_LIME} />
            </View>
          </Pressable>
        ) : null}

        <View style={styles.kpiGrid}>
          <Pressable
            style={styles.kpiCard}
            onPress={() =>
              navigation.navigate("Rental", {
                initialTab: "inventory",
                navNonce: Date.now()
              })
            }
          >
            <View style={styles.kpiHeader}>
              <View style={[styles.kpiIconWell, { backgroundColor: "rgba(201, 255, 53, 0.14)" }]}>
                <MaterialCommunityIcons name="tractor" size={20} color={APP_LIME} />
              </View>
              <Ionicons name="chevron-forward" size={16} color={APP_TEXT_MUTED} />
            </View>
            <Text style={styles.kpiValue}>
              {kpi.activeListings}
              <Text style={styles.kpiTotal}>/{kpi.totalListings}</Text>
            </Text>
            <Text style={styles.kpiLabel}>Live Items</Text>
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
            <View style={styles.kpiHeader}>
              <View style={[styles.kpiIconWell, { backgroundColor: "rgba(253, 224, 71, 0.14)" }]}>
                <Ionicons name="time-outline" size={20} color="#fde047" />
              </View>
              <Ionicons name="chevron-forward" size={16} color={APP_TEXT_MUTED} />
            </View>
            <Text style={[styles.kpiValue, kpi.pendingBookings > 0 ? { color: "#fde047" } : null]}>
              {kpi.pendingBookings}
            </Text>
            <Text style={styles.kpiLabel}>New Requests</Text>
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
            <View style={styles.kpiHeader}>
              <View style={[styles.kpiIconWell, { backgroundColor: "rgba(56, 189, 248, 0.14)" }]}>
                <Ionicons name="calendar-outline" size={19} color="#7dd3fc" />
              </View>
              <Ionicons name="chevron-forward" size={16} color={APP_TEXT_MUTED} />
            </View>
            <Text style={styles.kpiValue}>{kpi.approvedBookings}</Text>
            <Text style={styles.kpiLabel}>Confirmed Orders</Text>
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
            <View style={styles.kpiHeader}>
              <View style={[styles.kpiIconWell, { backgroundColor: "rgba(201, 255, 53, 0.14)" }]}>
                <Ionicons name="wallet-outline" size={19} color={APP_LIME} />
              </View>
              <Ionicons name="chevron-forward" size={16} color={APP_TEXT_MUTED} />
            </View>
            <Text style={[styles.kpiValue, { color: APP_LIME }]} numberOfLines={1}>
              {formatInr(kpi.estimatedRevenue)}
            </Text>
            <Text style={styles.kpiLabel}>Total Earned</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>Manage Your Business</Text>
        <View style={styles.menuGrid}>
          <Pressable
            style={styles.menuCard}
            onPress={() =>
              navigation.navigate("Rental", {
                initialTab: "bookings",
                bookingStatus: "All",
                navNonce: Date.now()
              })
            }
          >
            <View style={styles.menuIconWell}>
              <Ionicons name="calendar-clear-outline" size={22} color={APP_LIME} />
            </View>
            <Text style={styles.menuTitle}>Orders &amp; Schedule</Text>
            <Text style={styles.menuSub}>Accept or check farmer bookings</Text>
          </Pressable>

          <Pressable
            style={styles.menuCard}
            onPress={() =>
              navigation.navigate("Rental", {
                initialTab: "inventory",
                navNonce: Date.now()
              })
            }
          >
            <View style={styles.menuIconWell}>
              <Ionicons name="cube-outline" size={22} color={APP_LIME} />
            </View>
            <Text style={styles.menuTitle}>My Equipment</Text>
            <Text style={styles.menuSub}>Change daily rates or remove items</Text>
          </Pressable>

          <Pressable
            style={styles.menuCard}
            onPress={() => navigation.navigate(bankReady ? "ProviderPayouts" : "ProviderBankDetails", { purpose: "payouts" })}
          >
            <View style={styles.menuIconWell}>
              <Ionicons name="cash-outline" size={22} color={APP_LIME} />
            </View>
            <Text style={styles.menuTitle}>Bank &amp; Money</Text>
            <Text style={styles.menuSub}>Check payouts &amp; bank details</Text>
          </Pressable>

          <Pressable style={styles.menuCard} onPress={() => navigation.navigate("Services")}>
            <View style={styles.menuIconWell}>
              <Ionicons name="construct-outline" size={22} color={APP_LIME} />
            </View>
            <Text style={styles.menuTitle}>Farm Services</Text>
            <Text style={styles.menuSub}>Drone spraying, drivers &amp; workers</Text>
          </Pressable>
        </View>

        {!bookingsOn ? (
          <>
            <Text style={styles.sectionTitle}>3 Easy Steps to Start</Text>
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
          </>
        ) : (
          <Pressable style={styles.readyBadgeCard} onPress={() => navigation.navigate("Profile")}>
            <Ionicons name="checkmark-circle" size={18} color={APP_LIME} />
            <Text style={styles.readyBadgeText}>Account, Bank &amp; Listings Ready for Bookings</Text>
            <Ionicons name="chevron-forward" size={16} color={APP_TEXT_MUTED} />
          </Pressable>
        )}
      </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  loadingState: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  loadingText: { color: APP_TEXT_MUTED, fontSize: 13, fontWeight: "600" },
  body: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 36, gap: 16 },
  heroCard: {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 18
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
  refreshBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center"
  },
  heroGreeting: { color: "#ffffff", fontSize: 24, fontWeight: "800" },
  heroSub: { color: "#d1e2d7", fontSize: 14, lineHeight: 20, marginTop: 6 },
  heroBtnRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 16 },
  heroPrimaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 11
  },
  heroPrimaryText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  heroSecondaryBtn: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.24)",
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 11
  },
  heroSecondaryText: { color: APP_TEXT, fontSize: 13, fontWeight: "700" },
  alertBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "rgba(250, 204, 21, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(250, 204, 21, 0.45)",
    borderRadius: 18,
    padding: 14
  },
  alertIconWell: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#fde047",
    alignItems: "center",
    justifyContent: "center"
  },
  alertCopy: { flex: 1, minWidth: 0 },
  alertTitle: { color: "#fef08a", fontSize: 15, fontWeight: "800" },
  alertSub: { color: "#e8dec0", fontSize: 12, marginTop: 2 },
  alertActionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6
  },
  alertActionText: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "800" },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10
  },
  kpiCard: {
    width: "48.4%",
    flexGrow: 1,
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 16
  },
  kpiCardAlert: {
    borderColor: "rgba(253, 224, 71, 0.45)"
  },
  kpiHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12
  },
  kpiIconWell: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  kpiValue: { color: "#ffffff", fontSize: 24, fontWeight: "900" },
  kpiTotal: { color: APP_TEXT_MUTED, fontSize: 15, fontWeight: "700" },
  kpiLabel: { color: APP_TEXT_MUTED, fontSize: 13, fontWeight: "600", marginTop: 3 },
  sectionTitle: { color: APP_TEXT, fontSize: 17, fontWeight: "800", marginTop: 4 },
  menuGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10
  },
  menuCard: {
    width: "48.4%",
    flexGrow: 1,
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 15,
    gap: 6
  },
  menuIconWell: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4
  },
  menuTitle: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  menuSub: { color: APP_TEXT_MUTED, fontSize: 12, lineHeight: 17 },
  stepCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 16,
    padding: 14
  },
  stepCardDone: {
    borderColor: "rgba(201, 255, 53, 0.25)"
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
  cardDetail: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 3, lineHeight: 17 },
  readyBadgeCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#17231A",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.26)",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 13
  },
  readyBadgeText: {
    flex: 1,
    color: "#e2efe6",
    fontSize: 13,
    fontWeight: "700"
  }
});
