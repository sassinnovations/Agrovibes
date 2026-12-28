import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useIsFocused, useRoute, type RouteProp } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { LocationMapPicker } from "../../components/LocationMapPicker";
import { useNotificationPanel } from "../../context/NotificationPanelContext";
import { useLanguage } from "../../localization/LanguageContext";
import type { MainTabParamList } from "../../navigation/rootStackTypes";
import { navigateToRentalCart, navigateToRentalCategory } from "../../navigation/navigationRef";
import { useAndroidTabBackToHome } from "../../navigation/useAndroidScreenBack";
import { useAuth } from "../../auth/AuthContext";
import { cancelRentalBooking, fetchMyRentalBookings, fetchRentalListings, type CustomerRentalBooking } from "../../services/api";
import { getServerNow } from "../../services/serverClock";

type LiveRentalRow = Awaited<ReturnType<typeof fetchRentalListings>>["listings"][number];
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../theme/appColors";
import { useTopChromeInset } from "../../theme/topChromeInset";
import { uploadCustomerBookings } from "./customerRentalBookings";
import { minutesLeft } from "./rentalBookingTime";
import { RENTAL_CATALOG_SUBS } from "./rentalCatalog";
import { portalCategoryForListing } from "./rentalCategories";
import { filterRentalsWithinRadius, MAX_RENTAL_RADIUS_KM } from "./rentalLocationFilter";
import { getRentalCart, rentalCartLineKey, subscribeRentalCart, type RentalCartLine } from "./rentalCart";
import { openRentalLocationSettings, useRentalAutoLocation } from "./useRentalAutoLocation";

const HERO_TRACTOR = require("../../../assets/rentals/hero-tractor.png");
const RED_TRACTOR = require("../../../assets/rentals/red-tractor.png");
const HARVESTER = require("../../../assets/rentals/harvester.png");
const IMPLEMENT = require("../../../assets/rentals/implement.png");
const DRONE = require("../../../assets/rentals/drone.png");

type PrimaryCategoryCard = {
  id: "machinery" | "land" | "labour" | "drone" | "drivers" | "warehouse" | "soil" | "transplanting";
  titleKey?: string;
  subKey?: string;
  fallbackTitle: string;
  fallbackSub: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  accentBg: string;
};

const PRIMARY_CATEGORIES: PrimaryCategoryCard[] = [
  {
    id: "machinery",
    titleKey: "rentalsCatEquipment",
    subKey: "rentalsCatEquipmentSub",
    fallbackTitle: "Machinery & Tools",
    fallbackSub: "Tractors, pumps, rotavators & tools",
    icon: "tractor",
    accentBg: "rgba(201, 255, 53, 0.14)"
  },
  {
    id: "land",
    titleKey: "rentalsCatLand",
    subKey: "rentalsCatLandSub",
    fallbackTitle: "Farmland & Plots",
    fallbackSub: "Fertile plots for seasonal farming",
    icon: "sprout",
    accentBg: "rgba(74, 222, 128, 0.14)"
  },
  {
    id: "drivers",
    fallbackTitle: "Drivers / Operators",
    fallbackSub: "Skilled tractor & machine operators",
    icon: "steering",
    accentBg: "rgba(201, 255, 53, 0.12)"
  },
  {
    id: "warehouse",
    fallbackTitle: "Warehouses",
    fallbackSub: "Crop storage & godown spaces",
    icon: "warehouse",
    accentBg: "rgba(96, 165, 250, 0.14)"
  },
  {
    id: "labour",
    titleKey: "rentalsCatLabour",
    subKey: "rentalsCatLabourSub",
    fallbackTitle: "Farm Labour",
    fallbackSub: "Sowing, weeding & harvest teams",
    icon: "account-hard-hat",
    accentBg: "rgba(250, 204, 21, 0.14)"
  },
  {
    id: "drone",
    titleKey: "rentalsCatDrone",
    subKey: "rentalsCatDroneSub",
    fallbackTitle: "Drone Services",
    fallbackSub: "Crop spraying & field scouting",
    icon: "quadcopter",
    accentBg: "rgba(56, 189, 248, 0.14)"
  },
  {
    id: "transplanting",
    fallbackTitle: "Transplanting",
    fallbackSub: "Paddy & seedling planting crews",
    icon: "leaf",
    accentBg: "rgba(74, 222, 128, 0.12)"
  },
  {
    id: "soil",
    fallbackTitle: "Soil & Crop Care",
    fallbackSub: "Soil testing & nutrient reports",
    icon: "flask-outline",
    accentBg: "rgba(167, 139, 250, 0.14)"
  }
];

type ExploreItem = {
  id: string;
  categoryId: string;
  sub?: string;
  title: string;
  image: number;
};

const EXPLORE: ExploreItem[] = [
  { id: "tractors", categoryId: "machinery", sub: "tractors", title: "Tractors", image: RED_TRACTOR },
  { id: "harvesters", categoryId: "machinery", sub: "harvesters", title: "Harvesters", image: HARVESTER },
  { id: "implements", categoryId: "machinery", sub: "implements", title: "Implements", image: IMPLEMENT },
  { id: "drone", categoryId: "drone", title: "Drones", image: DRONE }
];

function rupee(value: number | string | null | undefined) {
  const n = Number(String(value ?? "").replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return "Rate on request";
  return `\u20B9${Math.round(n).toLocaleString("en-IN")}`;
}

function bookingStatusColors(status: string) {
  const s = String(status || "pending").toLowerCase();
  if (s === "approved" || s === "confirmed" || s === "completed") {
    return { bg: "rgba(34, 197, 94, 0.16)", border: "rgba(34, 197, 94, 0.45)", text: "#86efac" };
  }
  if (s === "rejected" || s === "declined" || s === "cancelled" || s === "expired" || s === "payment_failed" || s === "refund_required") {
    return { bg: "rgba(239, 68, 68, 0.16)", border: "rgba(239, 68, 68, 0.45)", text: "#fca5a5" };
  }
  return { bg: "rgba(250, 204, 21, 0.16)", border: "rgba(250, 204, 21, 0.45)", text: "#fde047" };
}

function formatBookingStatusLabel(status: string) {
  const s = String(status || "pending").trim().toLowerCase();
  if (s === "held") return "AWAITING PROVIDER";
  if (s === "payment_pending") return "PAYMENT DUE";
  if (s === "reserved") return "RESERVED · PAY NOW";
  if (s === "payment_failed") return "PAYMENT FAILED";
  if (s === "refund_required") return "REFUND INITIATED";
  if (s === "cancelled") return "CANCELLED";
  if (s === "rejected") return "DECLINED";
  return String(status || "pending").toUpperCase();
}

function formatBookingDateDisplay(raw: string) {
  const clean = String(raw || "").trim();
  if (!clean) return "Date not set";
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const parsed = new Date(`${clean}T00:00:00`);
    if (Number.isFinite(parsed.getTime())) {
      return parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
    }
  }
  return clean;
}

function cleanBookingPlace(raw?: string) {
  return String(raw || "").trim().replace(/,\s*$/, "");
}

export function RentalBookingsPortalScreen() {
  useAndroidTabBackToHome();
  const isFocused = useIsFocused();
  const route = useRoute<RouteProp<MainTabParamList, "Search">>();
  const { token } = useAuth();
  const { t } = useLanguage();
  const { openNotificationSheet, notificationUnreadCount } = useNotificationPanel();
  const topInset = useTopChromeInset();
  const scrollRef = useRef<ScrollView | null>(null);
  const [bookingsSectionY, setBookingsSectionY] = useState(0);
  const {
    lat: locationLat,
    lng: locationLng,
    label: location,
    status: geoStatus,
    source: geoSource,
    errorMessage: geoError,
    preciseMissing,
    refreshGps,
    setManualLocation,
    gpsBridgeElement
  } = useRentalAutoLocation(isFocused, token);
  const [locationOpen, setLocationOpen] = useState(false);
  const [mapMode, setMapMode] = useState<"current" | "manual" | null>(null);
  const [cart, setCart] = useState<RentalCartLine[]>([]);
  const [query, setQuery] = useState("");
  const [bookings, setBookings] = useState<CustomerRentalBooking[]>([]);
  const [clock, setClock] = useState(getServerNow);
  const [showAllBookings, setShowAllBookings] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState<CustomerRentalBooking | null>(null);
  const [cancellingBookingId, setCancellingBookingId] = useState<number | null>(null);
  const [bookingActionError, setBookingActionError] = useState("");
  const [liveListings, setLiveListings] = useState<LiveRentalRow[]>([]);
  const [loadingListings, setLoadingListings] = useState(false);
  const handledNonceRef = useRef<number | null>(null);

  const urgentPayBooking = useMemo(
    () =>
      bookings.find((row) => {
        const s = String(row.status || "").toLowerCase();
        if (s !== "payment_pending" && s !== "reserved") return false;
        const left = minutesLeft(row.reservationExpiresAt || row.paymentDueAt, clock);
        return left == null || left > 0;
      }) || null,
    [bookings, clock]
  );
  const urgentMinutesLeft = urgentPayBooking
    ? minutesLeft(urgentPayBooking.reservationExpiresAt || urgentPayBooking.paymentDueAt, clock)
    : null;

  const hasPaymentDue = Boolean(urgentPayBooking);

  const handleCancelBooking = useCallback(
    async (booking: CustomerRentalBooking) => {
      if (!token || cancellingBookingId != null) return;
      const numericId = Number(booking.id);
      if (!Number.isFinite(numericId) || numericId <= 0) return;
      setBookingActionError("");
      setCancellingBookingId(numericId);
      try {
        const { booking: updated } = await cancelRentalBooking(token, numericId);
        setBookings((prev) =>
          prev.map((row) => (Number(row.id) === numericId ? { ...row, ...updated, status: updated.status || "cancelled" } : row))
        );
        setSelectedBooking((prev) =>
          prev && Number(prev.id) === numericId ? { ...prev, ...updated, status: updated.status || "cancelled" } : prev
        );
      } catch (err) {
        setBookingActionError(err instanceof Error ? err.message : "Could not cancel booking.");
      } finally {
        setCancellingBookingId(null);
      }
    },
    [cancellingBookingId, token]
  );

  useEffect(() => {
    if (!hasPaymentDue) return;
    setClock(getServerNow());
    const timer = setInterval(() => setClock(getServerNow()), 15_000);
    return () => clearInterval(timer);
  }, [hasPaymentDue]);

  useEffect(() => {
    const params = route.params;
    if (!params?.focusBookings) return;
    setShowAllBookings(true);
    if (bookingsSectionY > 0) {
      scrollRef.current?.scrollTo({ y: Math.max(0, bookingsSectionY - 12), animated: true });
    }
    if (!bookings.length) return;
    if (params.navNonce && handledNonceRef.current === params.navNonce) return;
    handledNonceRef.current = params.navNonce ?? Date.now();
    const titleNeedle = String(params.focusTitle || "").trim().toLowerCase();
    const matched = titleNeedle
      ? bookings.find((b) => String(b.title || "").trim().toLowerCase().includes(titleNeedle))
      : undefined;
    if (matched) {
      setSelectedBooking(matched);
    } else if (bookings[0]) {
      setSelectedBooking(bookings[0]);
    }
  }, [bookings, bookingsSectionY, route.params]);

  useEffect(() => {
    return subscribeRentalCart(setCart);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setClock(getServerNow());
      if (token) {
        void uploadCustomerBookings(token).catch(() => undefined);
        void fetchMyRentalBookings(token)
          .then((data) => {
            if (!active) return;
            setClock(getServerNow());
            setBookings(data.bookings || []);
          })
          .catch(() => {
            if (active) setBookings([]);
          });
      }
      if (locationLat == null || locationLng == null) {
        setLiveListings([]);
        setLoadingListings(false);
      } else {
        setLoadingListings(true);
        void fetchRentalListings(token, {
          lat: locationLat,
          lng: locationLng,
          radiusKm: MAX_RENTAL_RADIUS_KM,
          requireLocation: true
        })
          .then((data) => {
            if (!active) return;
            const approved = (data.listings || []).filter(
              (row) => String(row.status || "").toLowerCase() === "approved"
            );
            setLiveListings(filterRentalsWithinRadius(approved, MAX_RENTAL_RADIUS_KM));
          })
          .catch(() => {
            if (active) setLiveListings([]);
          })
          .finally(() => {
            if (active) setLoadingListings(false);
          });
      }
      void getRentalCart().then((lines) => {
        if (active) setCart(lines);
      });
      return () => {
        active = false;
      };
    }, [locationLat, locationLng, token])
  );

  const near = { lat: locationLat, lng: locationLng };
  const openCategory = (categoryId: string, sub?: string, focusListingId?: string, autoBook?: boolean) =>
    navigateToRentalCategory(categoryId, location, { ...near, sub, focusListingId, autoBook });

  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of liveListings) {
      const catId = portalCategoryForListing(row.category, row.title);
      map[catId] = (map[catId] ?? 0) + 1;
    }
    return map;
  }, [liveListings]);

  const filteredExplore = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return EXPLORE;
    return EXPLORE.filter((item) => item.title.toLowerCase().includes(needle));
  }, [query]);

  const filteredListings = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return liveListings.slice(0, 12);
    return liveListings.filter((row) =>
      `${row.title} ${row.category} ${row.locationLabel || ""} ${row.providerName || ""}`
        .toLowerCase()
        .includes(needle)
    );
  }, [liveListings, query]);

  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const locationDisplay =
    geoStatus === "detecting" && locationLat == null
      ? "Detecting current location..."
      : location || t("rentalsAddLocation");
  const locationKickerText =
    geoSource === "manual"
      ? `${t("rentalsLocationLabel")} · Map`
      : geoSource === "gps" || geoStatus === "detecting"
        ? "Current location"
        : t("rentalsLocationLabel");

  return (
    <View style={styles.screen}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.body, { paddingTop: topInset + 10 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.topHeader}>
          <View style={styles.titleBlock}>
            <Text style={styles.pageTitle}>{t("rentalsHeaderTitle")}</Text>
            <Text style={styles.pageSub} numberOfLines={2}>
              {t("rentalsHeaderSub")}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              style={styles.iconCircle}
              onPress={() => navigateToRentalCart(location)}
              accessibilityRole="button"
              accessibilityLabel="Cart"
            >
              <Ionicons name="cart-outline" size={20} color={APP_TEXT} />
              {cartCount > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{cartCount}</Text>
                </View>
              ) : null}
            </Pressable>
            <Pressable
              style={styles.iconCircle}
              onPress={openNotificationSheet}
              accessibilityRole="button"
              accessibilityLabel="Notifications"
            >
              <Ionicons name="notifications-outline" size={20} color={APP_LIME} />
              {notificationUnreadCount > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{Math.min(99, notificationUnreadCount)}</Text>
                </View>
              ) : null}
            </Pressable>
          </View>
        </View>

        <View style={styles.locationPill}>
          <Pressable
            style={styles.locationPillMain}
            onPress={() => setLocationOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`Location ${locationDisplay}`}
          >
            <View style={styles.locationIconWell}>
              {geoStatus === "detecting" ? (
                <ActivityIndicator size="small" color={APP_TEXT_ON_LIME} />
              ) : (
                <Ionicons name="location-sharp" size={16} color={APP_TEXT_ON_LIME} />
              )}
            </View>
            <View style={styles.locationCopy}>
              <Text style={styles.locationKicker}>{locationKickerText}</Text>
              <Text style={styles.locationValue} numberOfLines={1}>
                {locationDisplay}
              </Text>
            </View>
            <Ionicons name="chevron-down" size={18} color={APP_LIME} />
          </Pressable>
          <Pressable
            style={styles.gpsRefreshMiniBtn}
            onPress={refreshGps}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Refresh current location"
          >
            <Ionicons name="locate" size={16} color={APP_LIME} />
          </Pressable>
        </View>

        {geoStatus === "permission_denied" || geoStatus === "gps_disabled" || geoStatus === "unavailable" || preciseMissing ? (
          <View style={styles.geoBanner}>
            <View style={styles.geoBannerHead}>
              <Ionicons name="warning-outline" size={18} color="#fde047" />
              <Text style={styles.geoBannerTitle}>
                {preciseMissing
                  ? "Approximate location enabled"
                  : geoStatus === "permission_denied"
                    ? "Location permission needed"
                    : "Current location unavailable"}
              </Text>
            </View>
            <Text style={styles.geoBannerText}>
              {preciseMissing
                ? "Turn on Precise location in App Settings so CropVibe detects your exact village instead of a nearby tower."
                : geoError}
            </Text>
            <View style={styles.geoBannerActions}>
              {Platform.OS !== "web" ? (
                <Pressable
                  style={styles.geoActionPrimary}
                  onPress={() =>
                    openRentalLocationSettings(
                      preciseMissing || geoStatus === "permission_denied" ? "permission" : "gps"
                    )
                  }
                >
                  <Text style={styles.geoActionPrimaryText}>
                    {preciseMissing
                      ? "Enable exact location"
                      : geoStatus === "permission_denied"
                        ? "Allow permission"
                        : "Turn on location"}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable style={styles.geoActionSecondary} onPress={refreshGps}>
                <Text style={styles.geoActionSecondaryText}>Retry</Text>
              </Pressable>
              <Pressable style={styles.geoActionSecondary} onPress={() => setMapMode("manual")}>
                <Text style={styles.geoActionSecondaryText}>Choose on map</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {urgentPayBooking ? (
          <Pressable
            style={styles.urgentPayBanner}
            onPress={() => navigateToRentalCart(location, urgentPayBooking.id)}
            accessibilityRole="button"
            accessibilityLabel={`Complete payment for ${urgentPayBooking.title}`}
          >
            <View style={styles.urgentPayIcon}>
              <Ionicons name="card-outline" size={18} color={APP_TEXT_ON_LIME} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.urgentPayTitle} numberOfLines={1}>
                Payment due · {urgentPayBooking.title}
              </Text>
              <Text style={styles.urgentPaySub} numberOfLines={1}>
                {urgentMinutesLeft != null
                  ? `Pay within ${urgentMinutesLeft} min to confirm your slot`
                  : "Complete payment to confirm your slot"}
              </Text>
            </View>
            <View style={styles.urgentPayBtn}>
              <Text style={styles.urgentPayBtnText}>Pay now →</Text>
            </View>
          </Pressable>
        ) : cart.length > 0 ? (
          <Pressable
            style={styles.urgentPayBanner}
            onPress={() => navigateToRentalCart(location)}
            accessibilityRole="button"
            accessibilityLabel="Complete rental checkout payment"
          >
            <View style={styles.urgentPayIcon}>
              <Ionicons name="card-outline" size={18} color={APP_TEXT_ON_LIME} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.urgentPayTitle} numberOfLines={1}>
                {cart.length === 1 ? `Complete payment · ${cart[0].title}` : `Complete payment (${cart.length} items)`}
              </Text>
              <Text style={styles.urgentPaySub} numberOfLines={1}>
                {cart[0]?.date
                  ? `${formatBookingDateDisplay(cart[0].date)}${cart[0]?.startTime ? ` · ${cart[0].startTime}${cart[0].endTime ? ` - ${cart[0].endTime}` : ""}` : ""}`
                  : "Slot ready in checkout · Tap Pay now"}
              </Text>
            </View>
            <View style={styles.urgentPayBtn}>
              <Text style={styles.urgentPayBtnText}>Pay now →</Text>
            </View>
          </Pressable>
        ) : null}

        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={APP_LIME} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t("rentalsSearchPlaceholder")}
            placeholderTextColor="#8e9893"
            style={styles.searchInput}
            returnKeyType="search"
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color="#8e9893" />
            </Pressable>
          ) : null}
        </View>

        <Pressable style={styles.hero} onPress={() => openCategory("machinery")}>
          <Image source={HERO_TRACTOR} style={styles.heroImage} resizeMode="cover" />
          <LinearGradient
            colors={["rgba(12, 26, 17, 0.94)", "rgba(18, 42, 25, 0.72)", "rgba(18, 42, 25, 0.18)"]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={styles.heroShade}
          />
          <View style={styles.heroCopy}>
            <View style={styles.heroTag}>
              <Ionicons name="shield-checkmark" size={12} color={APP_TEXT_ON_LIME} />
              <Text style={styles.heroTagText}>{t("rentalsHeroBadge")}</Text>
            </View>
            <Text style={styles.heroTitle}>
              {t("rentalsHeroTitle")}
              {"\n"}
              <Text style={styles.heroTitleAccent}>{t("rentalsHeroTitleAccent")}</Text>
            </Text>
            <Text style={styles.heroSub}>{t("rentalsHeroSub")}</Text>
            <View style={styles.heroBtn}>
              <Text style={styles.heroBtnText}>{t("rentalsHeroCta")}</Text>
              <Ionicons name="arrow-forward" size={15} color={APP_TEXT_ON_LIME} />
            </View>
          </View>
        </Pressable>

        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>{t("rentalsCategoriesTitle")}</Text>
          <Pressable onPress={() => openCategory("all")} hitSlop={8}>
            <Text style={styles.viewAll}>{t("rentalsViewAll")} →</Text>
          </Pressable>
        </View>

        <View style={styles.catGrid}>
          {PRIMARY_CATEGORIES.map((cat) => {
            const count = categoryCounts[cat.id] ?? 0;
            return (
              <Pressable
                key={cat.id}
                style={styles.catCard}
                onPress={() => openCategory(cat.id)}
                accessibilityRole="button"
                accessibilityLabel={cat.titleKey ? t(cat.titleKey) : cat.fallbackTitle}
              >
                <View style={styles.catCardTop}>
                  <View style={[styles.catIconWell, { backgroundColor: cat.accentBg }]}>
                    <MaterialCommunityIcons name={cat.icon} size={22} color={APP_LIME} />
                  </View>
                  {count > 0 ? (
                    <View style={styles.catCountPill}>
                      <Text style={styles.catCountText}>{count}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.catTitle} numberOfLines={1}>
                  {cat.titleKey ? t(cat.titleKey) : cat.fallbackTitle}
                </Text>
                <Text style={styles.catSub} numberOfLines={2}>
                  {cat.subKey ? t(cat.subKey) : cat.fallbackSub}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {filteredListings.length > 0 ? (
          <>
            <View style={styles.sectionHead}>
              <View>
                <Text style={styles.sectionTitle}>
                  {query.trim() ? `Matching Rentals (${filteredListings.length})` : t("rentalsAvailableTitle")}
                </Text>
                <Text style={styles.sectionSub}>{t("rentalsAvailableSub")}</Text>
              </View>
              {liveListings.length > 0 ? (
                <Pressable onPress={() => openCategory("all")} hitSlop={8}>
                  <Text style={styles.viewAll}>{t("rentalsViewAll")} →</Text>
                </Pressable>
              ) : null}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.liveRow}>
              {filteredListings.map((item) => {
                const catId = portalCategoryForListing(item.category, item.title);
                const fallback = RENTAL_CATALOG_SUBS[catId]?.[0]?.image ?? RED_TRACTOR;
                const imgUri = String(item.imageUrl || "").trim();
                const distance = Number(item.distanceKm);
                const placeText = [cleanBookingPlace(item.locationLabel || ""), Number.isFinite(distance) ? `${distance} km` : ""]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <View key={item.id} style={styles.liveCard}>
                    <Pressable
                      onPress={() => openCategory(catId, undefined, String(item.id))}
                      accessibilityRole="button"
                      accessibilityLabel={item.title}
                    >
                      <Image
                        source={imgUri ? { uri: imgUri } : fallback}
                        style={styles.livePhoto}
                        resizeMode={imgUri ? "cover" : "contain"}
                      />
                      <View style={styles.liveBody}>
                        <Text style={styles.liveTitle} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Text style={styles.liveMeta} numberOfLines={1}>
                          {placeText || item.category}
                        </Text>
                      </View>
                    </Pressable>
                    <View style={[styles.liveFooter, { paddingHorizontal: 10, paddingBottom: 10 }]}>
                      <Text style={styles.livePrice}>{rupee(item.dailyRate)}</Text>
                      <Pressable
                        style={styles.liveBookPill}
                        onPress={() => openCategory(catId, undefined, String(item.id), true)}
                        accessibilityRole="button"
                        accessibilityLabel={`Book ${item.title}`}
                      >
                        <Text style={styles.liveBookText}>{t("rentalsBookNow")}</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </>
        ) : null}

        {query.trim().length > 0 && filteredListings.length === 0 && filteredExplore.length === 0 ? (
          <Text style={styles.empty}>No rentals match "{query.trim()}".</Text>
        ) : !query.trim() && locationLat != null && locationLng != null && !loadingListings && liveListings.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="location-outline" size={22} color={APP_LIME} />
            <View style={styles.emptyBoxCopy}>
              <Text style={styles.emptyBoxTitle}>No nearby rentals</Text>
              <Text style={styles.emptyBoxSub}>
                No approved rentals found near {location}.
              </Text>
            </View>
          </View>
        ) : null}

        {filteredExplore.length > 0 ? (
          <>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>Explore Equipment</Text>
              <Pressable onPress={() => openCategory("all")} hitSlop={8}>
                <Text style={styles.viewAll}>{t("rentalsViewAll")} →</Text>
              </Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardRow}>
              {filteredExplore.map((item) => (
                <Pressable
                  key={item.id}
                  style={styles.photoCard}
                  onPress={() => openCategory(item.categoryId, item.sub)}
                  accessibilityRole="button"
                  accessibilityLabel={item.title}
                >
                  <Image source={item.image} style={styles.photo} resizeMode="cover" />
                  <LinearGradient colors={["transparent", "rgba(0,0,0,0.84)"]} style={styles.photoShade} />
                  <View style={styles.photoFooter}>
                    <Text style={styles.photoTitle}>{item.title}</Text>
                    <Ionicons name="arrow-forward-circle" size={20} color={APP_LIME} />
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          </>
        ) : null}

        <View style={styles.trustStrip}>
          <View style={styles.trustItem}>
            <Ionicons name="shield-checkmark-outline" size={18} color={APP_LIME} />
            <Text style={styles.trustText}>{t("rentalsTrustVerified")}</Text>
          </View>
          <View style={styles.trustDivider} />
          <View style={styles.trustItem}>
            <Ionicons name="pricetag-outline" size={18} color={APP_LIME} />
            <Text style={styles.trustText}>{t("rentalsTrustRates")}</Text>
          </View>
          <View style={styles.trustDivider} />
          <View style={styles.trustItem}>
            <Ionicons name="headset-outline" size={18} color={APP_LIME} />
            <Text style={styles.trustText}>{t("rentalsTrustSupport")}</Text>
          </View>
        </View>

        <View
          style={styles.sectionHead}
          onLayout={(event) => setBookingsSectionY(event.nativeEvent.layout.y)}
        >
          <Text style={styles.sectionTitle}>{t("rentalsBookingsTitle")}</Text>
          {bookings.length > 3 ? (
            <Pressable
              onPress={() => setShowAllBookings((prev) => !prev)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={showAllBookings ? "Show fewer bookings" : "Show all bookings"}
            >
              <Text style={styles.viewAll}>
                {showAllBookings ? "Show less" : `Show all (${bookings.length})`}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {bookings.length === 0 && cart.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="calendar-outline" size={24} color={APP_LIME} />
            <View style={styles.emptyBoxCopy}>
              <Text style={styles.emptyBoxTitle}>{t("rentalsBookingsEmptyTitle")}</Text>
              <Text style={styles.emptyBoxSub}>{t("rentalsBookingsEmptySub")}</Text>
            </View>
          </View>
        ) : (
          <>
            {cart.map((line) => {
              const slotLabel = [
                line.date ? formatBookingDateDisplay(line.date) : "",
                line.startTime ? (line.endTime ? `${line.startTime} - ${line.endTime}` : line.startTime) : ""
              ]
                .filter(Boolean)
                .join(" · ");
              const lineTotal = line.unitPrice * line.quantity;
              return (
                <View key={`cart-due-${rentalCartLineKey(line)}`} style={styles.bookingCard}>
                  <Pressable
                    style={styles.bookingCardMain}
                    onPress={() => navigateToRentalCart(location)}
                    accessibilityRole="button"
                  >
                    <View style={styles.bookingIconWell}>
                      <Ionicons name="card-outline" size={20} color={APP_LIME} />
                    </View>
                    <View style={styles.bookingCopy}>
                      <Text style={styles.bookingTitle} numberOfLines={1}>
                        {line.title}
                      </Text>
                      <Text style={styles.bookingMeta} numberOfLines={1}>
                        {slotLabel || line.category || "Selected slot"}
                      </Text>
                      {Number.isFinite(lineTotal) && lineTotal > 0 ? (
                        <Text style={styles.bookingAmountText}>{rupee(lineTotal)}</Text>
                      ) : null}
                    </View>
                    <View
                      style={[
                        styles.statusPill,
                        { backgroundColor: "rgba(250, 204, 21, 0.16)", borderColor: "rgba(250, 204, 21, 0.45)" }
                      ]}
                    >
                      <Text style={[styles.statusText, { color: "#fde047" }]}>PAYMENT DUE</Text>
                    </View>
                  </Pressable>
                  <View style={styles.bookingPayBar}>
                    <Text style={styles.bookingPayCountdown}>Ready in checkout · Confirm by paying</Text>
                    <Pressable
                      style={styles.bookingPayNowBtn}
                      onPress={() => navigateToRentalCart(location)}
                      accessibilityRole="button"
                      accessibilityLabel={`Pay now for ${line.title}`}
                    >
                      <Text style={styles.bookingPayNowText}>Pay now →</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
            {(showAllBookings ? bookings : bookings.slice(0, 3)).map((booking) => {
              const rawStatus = String(booking.status || "").toLowerCase();
              const left = minutesLeft(booking.reservationExpiresAt || booking.paymentDueAt, clock);
              const isPayable = rawStatus === "payment_pending" || rawStatus === "reserved";
              const paymentExpired = rawStatus === "expired" || (isPayable && left === 0);
              const effectiveStatus = paymentExpired ? "expired" : rawStatus;
              const canPayNow = isPayable && !paymentExpired;
              const colors = bookingStatusColors(effectiveStatus);
              const amount = Number(booking.amount);
              return (
                <View key={booking.id} style={styles.bookingCard}>
                  <Pressable
                    style={styles.bookingCardMain}
                    onPress={() => setSelectedBooking(booking)}
                    accessibilityRole="button"
                  >
                    <View style={styles.bookingIconWell}>
                      <MaterialCommunityIcons name="tractor" size={20} color={APP_LIME} />
                    </View>
                    <View style={styles.bookingCopy}>
                      <Text style={styles.bookingTitle} numberOfLines={1}>
                        {booking.title}
                      </Text>
                      <Text style={styles.bookingMeta} numberOfLines={1}>
                        {booking.bookingCode ? `${booking.bookingCode} · ` : ""}
                        {formatBookingDateDisplay(booking.date)}
                        {booking.time ? ` · ${booking.time}` : ""}
                        {cleanBookingPlace(booking.location) ? ` · ${cleanBookingPlace(booking.location)}` : ""}
                      </Text>
                      {Number.isFinite(amount) && amount > 0 ? (
                        <Text style={styles.bookingAmountText}>{rupee(amount)}</Text>
                      ) : null}
                    </View>
                    <View style={[styles.statusPill, { backgroundColor: colors.bg, borderColor: colors.border }]}>
                      <Text style={[styles.statusText, { color: colors.text }]}>
                        {formatBookingStatusLabel(effectiveStatus)}
                      </Text>
                    </View>
                  </Pressable>
                  {canPayNow ? (
                    <View style={styles.bookingPayBar}>
                      <Text style={styles.bookingPayCountdown}>
                        {left != null ? `Pay within ${left} min` : "30-minute payment window open"}
                      </Text>
                      <Pressable
                        style={styles.bookingPayNowBtn}
                        onPress={() => navigateToRentalCart(location, booking.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`Pay now for ${booking.title}`}
                      >
                        <Text style={styles.bookingPayNowText}>Pay now →</Text>
                      </Pressable>
                    </View>
                  ) : paymentExpired || effectiveStatus === "expired" ? (
                    <Text style={styles.bookingExpiredNote}>
                      Payment window ended. This request has expired.
                    </Text>
                  ) : null}
                </View>
              );
            })}
            {bookings.length > 3 ? (
              <Pressable
                style={styles.showAllBookingsBtn}
                onPress={() => setShowAllBookings((prev) => !prev)}
                accessibilityRole="button"
              >
                <Text style={styles.showAllBookingsText}>
                  {showAllBookings ? "Show less" : `Show all bookings (${bookings.length})`}
                </Text>
                <Ionicons
                  name={showAllBookings ? "chevron-up" : "chevron-down"}
                  size={15}
                  color={APP_LIME}
                />
              </Pressable>
            ) : null}
          </>
        )}
      </ScrollView>

      <Modal visible={locationOpen} transparent animationType="fade" onRequestClose={() => setLocationOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setLocationOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <Text style={styles.sheetTitle}>Where do you need it?</Text>
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                setLocationOpen(false);
                refreshGps();
              }}
            >
              <Ionicons name="navigate" size={18} color={APP_LIME} />
              <Text style={styles.sheetLabel}>Use current location</Text>
            </Pressable>
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                setLocationOpen(false);
                setMapMode("manual");
              }}
            >
              <Ionicons name="map-outline" size={18} color={APP_LIME} />
              <Text style={styles.sheetLabel}>Add manually on the map</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
      <Modal
        visible={Boolean(selectedBooking)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setBookingActionError("");
          setSelectedBooking(null);
        }}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => {
            setBookingActionError("");
            setSelectedBooking(null);
          }}
        >
          <Pressable style={styles.detailSheet} onPress={() => undefined}>
            {selectedBooking ? (() => {
              const rawStatus = String(selectedBooking.status || "").toLowerCase();
              const expiresAt = selectedBooking.reservationExpiresAt || selectedBooking.paymentDueAt;
              const left = minutesLeft(expiresAt, clock);
              const isPayable = rawStatus === "payment_pending" || rawStatus === "reserved";
              const paymentExpired = rawStatus === "expired" || (isPayable && left === 0);
              const effectiveStatus = paymentExpired ? "expired" : rawStatus;
              const canPaySelected = isPayable && !paymentExpired;
              const canCancelSelected =
                Boolean(token) &&
                Number.isFinite(Number(selectedBooking.id)) &&
                Number(selectedBooking.id) > 0 &&
                ["reserved", "held", "payment_pending", "pending", "approved", "confirmed"].includes(effectiveStatus);
              const isCancelling = cancellingBookingId === Number(selectedBooking.id);
              const amount = Number(selectedBooking.amount);
              return (
                <>
                  <View style={styles.detailHead}>
                    <Text style={styles.detailTitle}>{selectedBooking.title}</Text>
                    <Pressable
                      onPress={() => {
                        setBookingActionError("");
                        setSelectedBooking(null);
                      }}
                      hitSlop={8}
                    >
                      <Ionicons name="close" size={22} color={APP_TEXT} />
                    </Pressable>
                  </View>
                  <View style={styles.detailBox}>
                    {selectedBooking.bookingCode ? (
                      <Text style={styles.detailRowText}>
                        <Text style={styles.detailRowLabel}>Booking ID: </Text>
                        {selectedBooking.bookingCode}
                      </Text>
                    ) : null}
                    <Text style={styles.detailRowText}>
                      <Text style={styles.detailRowLabel}>Status: </Text>
                      {formatBookingStatusLabel(effectiveStatus)}
                      {canPaySelected && left != null ? ` (${left} min left)` : ""}
                    </Text>
                    <Text style={styles.detailRowText}>
                      <Text style={styles.detailRowLabel}>Date: </Text>
                      {formatBookingDateDisplay(selectedBooking.date)}
                      {selectedBooking.time ? ` · ${selectedBooking.time}` : ""}
                      {selectedBooking.durationHours ? ` (${selectedBooking.durationHours}h)` : ""}
                    </Text>
                    <Text style={styles.detailRowText}>
                      <Text style={styles.detailRowLabel}>Location: </Text>
                      {cleanBookingPlace(selectedBooking.location) || "On-site"}
                    </Text>
                    {Number.isFinite(amount) && amount > 0 ? (
                      <Text style={styles.detailRowText}>
                        <Text style={styles.detailRowLabel}>Amount: </Text>
                        {rupee(amount)}
                      </Text>
                    ) : null}
                    {selectedBooking.note ? (
                      <Text style={styles.detailRowText}>
                        <Text style={styles.detailRowLabel}>Details: </Text>
                        {selectedBooking.note}
                      </Text>
                    ) : null}
                    {paymentExpired || effectiveStatus === "expired" ? (
                      <Text style={styles.bookingExpiredNote}>
                        Payment window ended. This slot has been released.
                      </Text>
                    ) : null}
                    {bookingActionError ? <Text style={styles.bookingExpiredNote}>{bookingActionError}</Text> : null}
                  </View>
                  <View style={styles.detailActions}>
                    {canPaySelected ? (
                      <Pressable
                        style={styles.detailCloseBtn}
                        onPress={() => {
                          const id = selectedBooking.id;
                          setBookingActionError("");
                          setSelectedBooking(null);
                          navigateToRentalCart(location, id);
                        }}
                      >
                        <Text style={styles.detailCloseText}>
                          Pay now{left != null ? ` (${left} min left)` : ""} →
                        </Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        style={styles.detailCloseBtn}
                        onPress={() => {
                          setBookingActionError("");
                          setSelectedBooking(null);
                        }}
                      >
                        <Text style={styles.detailCloseText}>Done</Text>
                      </Pressable>
                    )}
                    {canCancelSelected ? (
                      <Pressable
                        style={styles.detailCancelBtn}
                        disabled={isCancelling}
                        onPress={() => void handleCancelBooking(selectedBooking)}
                      >
                        <Text style={styles.detailCancelText}>
                          {isCancelling ? "Cancelling..." : "Cancel & release slot"}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </>
              );
            })() : null}
          </Pressable>
        </Pressable>
      </Modal>
      <LocationMapPicker
        open={mapMode !== null}
        mode={mapMode || "auto"}
        label={
          location === "Add location" ||
          location === "Detecting location..." ||
          location === "Detecting current location..." ||
          location === "Finding address..." ||
          location === "Location unavailable"
            ? ""
            : location
        }
        lat={locationLat}
        lng={locationLng}
        onClose={() => setMapMode(null)}
        onSelect={(value) => {
          setManualLocation({ label: value.label, lat: value.lat, lng: value.lng });
          setMapMode(null);
        }}
      />
      {gpsBridgeElement}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  body: { paddingHorizontal: 16, paddingBottom: 36 },
  topHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12
  },
  titleBlock: { flex: 1 },
  pageTitle: { color: "#ffffff", fontSize: 28, fontWeight: "800", letterSpacing: -0.3 },
  pageSub: { color: APP_TEXT_MUTED, fontSize: 13, marginTop: 3, lineHeight: 18 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2 },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#1E221E",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  badge: {
    position: "absolute",
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4
  },
  badgeText: { color: APP_TEXT_ON_LIME, fontSize: 10, fontWeight: "800" },
  locationPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.22)"
  },
  locationPillMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 0
  },
  locationIconWell: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  locationCopy: { flex: 1, minWidth: 0 },
  locationKicker: { color: APP_TEXT_MUTED, fontSize: 11, fontWeight: "700" },
  locationValue: { color: APP_TEXT, fontSize: 14, fontWeight: "800", marginTop: 1 },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 12,
    marginBottom: 14,
    backgroundColor: "#1E221E",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 14,
    paddingHorizontal: 14
  },
  searchInput: {
    flex: 1,
    color: "#ffffff",
    fontSize: 14,
    paddingVertical: 12,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as any) : null)
  },
  hero: {
    minHeight: 184,
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: "#122618",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.2)"
  },
  heroImage: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%" },
  heroShade: { ...StyleSheet.absoluteFillObject },
  heroCopy: { paddingHorizontal: 18, paddingVertical: 16, maxWidth: "74%" },
  heroTag: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginBottom: 8
  },
  heroTagText: { color: APP_TEXT_ON_LIME, fontSize: 10, fontWeight: "800", letterSpacing: 0.4 },
  heroTitle: { color: "#ffffff", fontSize: 23, fontWeight: "800", lineHeight: 28 },
  heroTitleAccent: { color: APP_LIME },
  heroSub: { color: "#dbe8df", fontSize: 12, marginTop: 6, lineHeight: 17 },
  heroBtn: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 14,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9
  },
  heroBtnText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 22,
    marginBottom: 12
  },
  sectionTitle: { color: APP_TEXT, fontSize: 18, fontWeight: "800" },
  sectionSub: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2 },
  viewAll: { color: APP_LIME, fontSize: 13, fontWeight: "700" },
  catGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10
  },
  catCard: {
    width: "48.4%",
    flexGrow: 1,
    backgroundColor: "#1B1F1B",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 13,
    minHeight: 104
  },
  catCardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8
  },
  catIconWell: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center"
  },
  catCountPill: {
    minWidth: 22,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: "rgba(201, 255, 53, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.35)",
    alignItems: "center",
    justifyContent: "center"
  },
  catCountText: { color: APP_LIME, fontSize: 11, fontWeight: "800" },
  catTitle: { color: "#ffffff", fontSize: 15, fontWeight: "800" },
  catSub: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 3, lineHeight: 16 },
  liveRow: { gap: 12, paddingRight: 8 },
  liveCard: {
    width: 196,
    borderRadius: 16,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    overflow: "hidden"
  },
  livePhoto: { width: "100%", height: 116, backgroundColor: "#15251a" },
  liveBody: { padding: 12 },
  liveTitle: { color: "#ffffff", fontSize: 14, fontWeight: "800" },
  liveMeta: { color: APP_TEXT_MUTED, fontSize: 11, marginTop: 3 },
  liveFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 10,
    gap: 8
  },
  livePrice: { color: APP_LIME, fontSize: 14, fontWeight: "800", flex: 1 },
  liveBookPill: {
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  liveBookText: { color: APP_TEXT_ON_LIME, fontSize: 11, fontWeight: "800" },
  empty: { color: APP_TEXT_MUTED, marginBottom: 12 },
  cardRow: { gap: 12, paddingRight: 8 },
  photoCard: {
    width: 152,
    height: 140,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: "#1c1c1c",
    justifyContent: "flex-end",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)"
  },
  photo: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%" },
  photoShade: { position: "absolute", left: 0, right: 0, bottom: 0, height: 74 },
  photoFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingBottom: 10
  },
  photoTitle: { color: "#ffffff", fontSize: 15, fontWeight: "800" },
  trustStrip: {
    marginTop: 22,
    borderRadius: 16,
    backgroundColor: "#162A1B",
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.22)",
    paddingVertical: 14,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  trustItem: { flex: 1, alignItems: "center", gap: 5, paddingHorizontal: 4 },
  trustText: { color: "#e8f3eb", fontSize: 11, fontWeight: "700", textAlign: "center" },
  trustDivider: { width: 1, height: 28, backgroundColor: "rgba(255,255,255,0.12)" },
  emptyBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 16,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14
  },
  emptyBoxCopy: { flex: 1 },
  emptyBoxTitle: { color: "#ffffff", fontSize: 14, fontWeight: "800" },
  emptyBoxSub: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2, lineHeight: 17 },
  bookingCard: {
    borderRadius: 16,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 12,
    marginBottom: 10,
    gap: 10
  },
  bookingCardMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  bookingIconWell: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  bookingCopy: { flex: 1, minWidth: 0 },
  bookingTitle: { color: "#ffffff", fontSize: 15, fontWeight: "800" },
  bookingMeta: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 3 },
  bookingAmountText: { color: APP_LIME, fontSize: 13, fontWeight: "800", marginTop: 3 },
  bookingPayBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)"
  },
  bookingPayCountdown: { color: "#fde047", fontSize: 12, fontWeight: "700", flex: 1 },
  bookingPayNowBtn: {
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8
  },
  bookingPayNowText: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "800" },
  bookingExpiredNote: { color: "#fca5a5", fontSize: 12, fontWeight: "600", marginTop: 2 },
  statusPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  statusText: { fontSize: 10, fontWeight: "800", letterSpacing: 0.3 },
  showAllBookingsBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 2,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.25)"
  },
  showAllBookingsText: { color: APP_LIME, fontSize: 13, fontWeight: "700" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  sheet: { backgroundColor: "#1c1f1c", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18, paddingBottom: 30 },
  sheetTitle: { color: "#ffffff", fontSize: 18, fontWeight: "800", marginBottom: 12 },
  sheetRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
  sheetLabel: { color: "#ffffff", fontSize: 15, fontWeight: "700" },
  detailSheet: {
    backgroundColor: "#1B1F1B",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    padding: 18,
    paddingBottom: 28,
    gap: 14
  },
  detailHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  detailTitle: { flex: 1, color: "#ffffff", fontSize: 18, fontWeight: "800" },
  detailBox: {
    backgroundColor: "#121412",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
    gap: 8
  },
  detailRowLabel: { color: APP_LIME, fontWeight: "700" },
  detailRowText: { color: APP_TEXT, fontSize: 13, lineHeight: 19 },
  detailCloseBtn: {
    backgroundColor: APP_LIME,
    borderRadius: 999,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center"
  },
  detailCloseText: { color: APP_TEXT_ON_LIME, fontSize: 14, fontWeight: "800" },
  detailActions: { gap: 10 },
  detailCancelBtn: {
    borderRadius: 999,
    minHeight: 42,
    borderWidth: 1,
    borderColor: "rgba(248, 113, 113, 0.45)",
    backgroundColor: "rgba(248, 113, 113, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  detailCancelText: { color: "#fca5a5", fontSize: 13, fontWeight: "800" },
  gpsRefreshMiniBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  geoBanner: {
    marginTop: 10,
    borderRadius: 16,
    backgroundColor: "#262313",
    borderWidth: 1,
    borderColor: "rgba(253, 224, 71, 0.38)",
    padding: 12,
    gap: 8
  },
  geoBannerHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  geoBannerTitle: { color: "#fde047", fontSize: 14, fontWeight: "800" },
  geoBannerText: { color: "#f3f4f6", fontSize: 12, lineHeight: 18 },
  geoBannerActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  geoActionPrimary: {
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7
  },
  geoActionPrimaryText: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "800" },
  geoActionSecondary: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    backgroundColor: "#1B1F1B",
    paddingHorizontal: 12,
    paddingVertical: 7
  },
  geoActionSecondaryText: { color: APP_TEXT, fontSize: 12, fontWeight: "700" },
  urgentPayBanner: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 16,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.42)",
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  urgentPayIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  urgentPayTitle: { color: "#ffffff", fontSize: 13, fontWeight: "800" },
  urgentPaySub: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 1 },
  urgentPayBtn: {
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6
  },
  urgentPayBtnText: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "800" }
});
