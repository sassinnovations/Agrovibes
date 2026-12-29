import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Image, type ImageSourcePropType, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../auth/AuthContext";
import type { RootStackParamList } from "../../navigation/rootStackTypes";
import { bookPublicRental, fetchRentalListings, fetchRentalSlots, type RentalSlot } from "../../services/api";
import { navigateToRentalCart, navigateToRentalCategory, navigationRef } from "../../navigation/navigationRef";
import { useAndroidNestedStackBack } from "../../navigation/useAndroidScreenBack";
import { APP_BLACK, APP_LIME, APP_SURFACE, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../theme/appColors";
import { BookingDateField } from "./BookingDateField";
import { portalCategoryForListing, RENTAL_CATEGORIES, rentalCategoryById } from "./rentalCategories";
import { RENTAL_CATALOG_SUBS, rentalSubCategoryForListing, type RentalCatalogItem, type RentalCatalogSub } from "./rentalCatalog";
import { displayDateToIso, isSlotPast, isoToDisplayDate, todayIso } from "./rentalBookingTime";
import { addRentalCartLine, getRentalCart } from "./rentalCart";
import { filterRentalsWithinRadius, MAX_RENTAL_RADIUS_KM } from "./rentalLocationFilter";
import { readRentalPlace } from "./rentalPlace";
import { providerCoverFor } from "../provider/dashboard/providerAssets";

const BACK_ICON = require("../../../assets/market/back-icon.png");
const SIDE_CARD_W = 74;
const SIDE_CARD_H = 88;
const SIDEBAR_W = 16 + SIDE_CARD_W + 10;
const TILE_BG = "#303132";

function listingImageUrl(item: RentalCatalogItem) {
  const source = item.image;
  if (source && typeof source === "object" && "uri" in source && typeof source.uri === "string") {
    const uri = source.uri.trim();
    return uri || undefined;
  }
  return undefined;
}

function rentalImageFit(source: ImageSourcePropType): "cover" | "contain" {
  if (source && typeof source === "object" && "uri" in source && source.uri) return "cover";
  return "contain";
}

function rupee(n: number) {
  return "\u20B9" + Math.round(n).toLocaleString("en-IN");
}

function unitPrice(item: RentalCatalogItem) {
  if (item.price <= 0) return "Rate on request";
  if (item.reviewLabel === "New") return `${rupee(item.price)}/${item.unitLabel}`;
  return `${rupee(Math.max(1, Math.round(item.price / 10)))}/${item.unitLabel}`;
}

function liveListingToCatalog(row: {
  id: string | number;
  title: string;
  category: string;
  channel: string;
  providerName?: string;
  imageUrl?: string | null;
  dailyRate?: number | string | null;
  rateUnit?: string | null;
  bookingMode?: "instant" | "request" | string | null;
  locationLabel?: string | null;
  distanceKm?: number | string | null;
  providerUserId?: number | null;
  verified?: boolean;
}): RentalCatalogItem {
  const categoryId = portalCategoryForListing(row.category, row.title);
  const subCategoryId = rentalSubCategoryForListing(row.category, row.title, categoryId);
  const provider = row.providerName?.trim();
  const distance = Number(row.distanceKm);
  const place = String(row.locationLabel || "").trim().replace(/,\s*$/, "");
  const away = Number.isFinite(distance) ? `${distance} km away` : "";
  const price = Number(String(row.dailyRate ?? "").replace(/[^0-9.]/g, "")) || 0;
  const uploaded = String(row.imageUrl || "").trim();
  const bookingMode = String(row.bookingMode || "instant").toLowerCase() === "request" ? "request" : "instant";
  return {
    id: String(row.id),
    categoryId,
    subCategoryId,
    title: row.title,
    subtitle: [row.category, row.channel, provider, place, away].filter(Boolean).join(" · "),
    detail: `${row.title} is an approved Cropvibe listing.`,
    rating: 0,
    reviewLabel: "New",
    eta: bookingMode === "request" ? "Approval" : "Instant",
    tag: bookingMode === "request" ? "Approval" : "Instant",
    options: ["Book"],
    discountPct: 0,
    price,
    mrp: price,
    unitLabel: row.rateUnit || "Booking",
    image: providerCoverFor(row.title, row.category, uploaded || undefined),
    providerUserId: row.providerUserId ?? null,
    bookingMode,
    verified: Boolean(row.verified)
  };
}

function parseCoord(value: unknown, maxAbs: number): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= maxAbs) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && Math.abs(parsed) <= maxAbs) return parsed;
  }
  return undefined;
}

export function RentalCategoryScreen() {
  useAndroidNestedStackBack();
  const { token, user } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "RentalCategory">>();
  const routeLocation = route.params?.location || "Add location";
  const routeLat = parseCoord(route.params?.lat, 90);
  const routeLng = parseCoord(route.params?.lng, 180);
  const [resolvedPlace, setResolvedPlace] = useState<{ label: string; lat?: number; lng?: number }>({
    label: routeLocation,
    lat: routeLat,
    lng: routeLng
  });
  const location = resolvedPlace.label || routeLocation;
  const nearLat = resolvedPlace.lat;
  const nearLng = resolvedPlace.lng;
  const category = rentalCategoryById(route.params?.categoryId || "");
  const routeSub = String(route.params?.sub || "").trim();
  const focusListingId = String(route.params?.focusListingId || "").trim();
  const autoBook = Boolean(route.params?.autoBook);
  const { width } = useWindowDimensions();
  const subs = category ? RENTAL_CATALOG_SUBS[category.id] ?? [] : [];
  const [activeSub, setActiveSub] = useState(() => {
    if (routeSub && subs.some((item) => item.id === routeSub)) return routeSub;
    return "";
  });
  const [selected, setSelected] = useState<RentalCatalogItem | null>(null);
  const [option, setOption] = useState("");
  const [cartCount, setCartCount] = useState(0);
  const [liveItems, setLiveItems] = useState<RentalCatalogItem[]>([]);
  const [loadingLive, setLoadingLive] = useState(true);
  const focusedListingRef = React.useRef<string>("");
  const [bookRow, setBookRow] = useState<RentalCatalogItem | null>(null);
  const [bookDate, setBookDate] = useState(todayIso);
  const [bookTime, setBookTime] = useState("");
  const [bookEndTime, setBookEndTime] = useState("");
  const [slots, setSlots] = useState<RentalSlot[]>([]);
  const [slotsMode, setSlotsMode] = useState<"instant" | "request">("instant");
  const [slotsReservationMin, setSlotsReservationMin] = useState(15);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState("");
  const [slotsRetryNonce, setSlotsRetryNonce] = useState(0);
  const [bookBusy, setBookBusy] = useState(false);
  const [bookError, setBookError] = useState("");
  const [bookNotice, setBookNotice] = useState("");
  const [bookClock, setBookClock] = useState(Date.now);

  useEffect(() => {
    if (!bookRow) return;
    const timer = setInterval(() => setBookClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [bookRow]);

  useEffect(() => {
    if (!token || !bookRow || bookDate.length < 4) {
      setSlots([]);
      setSlotsError("");
      return;
    }
    let active = true;
    setSlotsLoading(true);
    setSlotsError("");
    void fetchRentalSlots(token, bookRow.id, bookDate)
      .then((data) => {
        if (!active) return;
        const nextSlots = data.slots || [];
        setSlots(nextSlots);
        setSlotsMode(
          String(data.bookingMode || bookRow.bookingMode || "instant").toLowerCase() === "request"
            ? "request"
            : "instant"
        );
        if (Number.isFinite(Number(data.reservationMinutes))) {
          setSlotsReservationMin(Number(data.reservationMinutes));
        }
        setBookTime((prev) => {
          const valid = nextSlots.some((s) => s.time === prev && s.available && !isSlotPast(bookDate, s.time));
          if (!valid) setBookEndTime("");
          return valid ? prev : "";
        });
      })
      .catch((err) => {
        if (active) {
          setSlots([]);
          setSlotsError(err instanceof Error ? err.message : "Could not load time slots.");
        }
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [bookDate, bookRow, slotsRetryNonce, token]);

  const effectiveBookMode: "instant" | "request" =
    slotsMode || (bookRow?.bookingMode === "request" ? "request" : "instant");

  const selectedRange = useMemo(() => {
    if (!bookTime || !slots.length) return null;
    const startIdx = slots.findIndex((s) => s.time === bookTime);
    if (startIdx < 0) return null;
    const startSlot = slots[startIdx];
    const endIdx = bookEndTime
      ? slots.findIndex(
          (s) =>
            (s.endTime || s.time) === bookEndTime &&
            (s.startMinutes ?? 0) >= (startSlot.startMinutes ?? 0)
        )
      : startIdx;
    const resolvedEndIdx = endIdx >= startIdx ? endIdx : startIdx;
    const endSlot = slots[resolvedEndIdx];
    const startMin = startSlot.startMinutes ?? 360;
    const endMin = endSlot.endMinutes ?? startMin + 60;
    const durationHours = Math.max(0.5, Number(((endMin - startMin) / 60).toFixed(2)));
    const baseRate = Number(bookRow?.price || 0);
    const unit = String(bookRow?.unitLabel || "").toLowerCase();
    const isHourly = unit.includes("hour") || unit === "hr" || unit === "hrs";
    const price = baseRate > 0 ? (isHourly ? Math.max(1, Math.round(baseRate * durationHours)) : Math.round(baseRate)) : 0;
    return {
      startTime: startSlot.startTime || startSlot.time,
      endTime: endSlot.endTime || endSlot.time,
      startMinutes: startMin,
      endMinutes: endMin,
      durationHours,
      price
    };
  }, [bookEndTime, bookRow?.price, bookRow?.unitLabel, bookTime, slots]);

  const endOptions = useMemo(() => {
    if (!bookTime || !slots.length) return [];
    const startIdx = slots.findIndex((s) => s.time === bookTime);
    if (startIdx < 0) return [];
    const contiguous: RentalSlot[] = [];
    for (let i = startIdx; i < slots.length; i += 1) {
      const slot = slots[i];
      if (!slot.available || isSlotPast(bookDate, slot.time, bookClock)) break;
      if (i > startIdx) {
        const prevEnd = slots[i - 1].endMinutes;
        if (prevEnd != null && slot.startMinutes != null && slot.startMinutes !== prevEnd) break;
      }
      contiguous.push(slot);
    }
    return contiguous;
  }, [bookDate, bookTime, bookClock, slots]);

  const openBookNowModal = (row: RentalCatalogItem) => {
    if (!token) {
      setBookError("Sign in again to book this listing.");
      Alert.alert("Sign in required", "Sign in again to book this listing.");
      return;
    }
    if (ownListing(row)) {
      Alert.alert("Own listing", "You cannot book your own listing.");
      return;
    }
    if (!Number.isFinite(row.price) || row.price < 1) {
      Alert.alert("Rate required", "This listing needs a daily rate before it can be booked.");
      return;
    }
    setSelected(null);
    setBookError("");
    setBookDate(todayIso());
    setBookTime("");
    setBookEndTime("");
    setSlotsMode(row.bookingMode === "request" ? "request" : "instant");
    setBookRow(row);
  };

  const addSelectedToCart = async () => {
    if (!bookRow || !selectedRange || bookBusy) return;
    if (bookDate.length < 4 || bookDate < todayIso()) {
      setBookError("Choose today or a future date.");
      return;
    }
    if (isSlotPast(bookDate, selectedRange.startTime, bookClock)) {
      setBookTime("");
      setBookEndTime("");
      setBookError("That time slot has already passed. Choose a later time.");
      return;
    }
    setBookBusy(true);
    setBookError("");
    try {
      const catTitle = category?.title || rentalCategoryById(bookRow.categoryId)?.title || "Rentals";
      const nextLines = await addRentalCartLine({
        listingId: bookRow.id,
        title: bookRow.title,
        category: catTitle,
        option: bookRow.options[0] || bookRow.unitLabel || "Slot",
        quantity: 1,
        unitPrice: selectedRange.price > 0 ? selectedRange.price : bookRow.price,
        unitLabel: bookRow.unitLabel,
        rateUnit: bookRow.unitLabel,
        mrp: bookRow.mrp,
        imageUrl: listingImageUrl(bookRow),
        date: bookDate,
        startTime: selectedRange.startTime,
        endTime: selectedRange.endTime,
        startMinutes: selectedRange.startMinutes,
        endMinutes: selectedRange.endMinutes,
        durationHours: selectedRange.durationHours,
        bookingMode: "instant"
      });
      setCartCount(nextLines.reduce((sum, line) => sum + line.quantity, 0));
      const addedTitle = bookRow.title;
      setBookRow(null);
      setBookNotice(
        `${addedTitle} (${isoToDisplayDate(bookDate)}, ${selectedRange.startTime} – ${selectedRange.endTime}) added to cart. Slots reserve at checkout.`
      );
      navigateToRentalCart(location);
    } catch (err) {
      setBookError(err instanceof Error ? err.message : "Could not add slot to cart.");
    } finally {
      setBookBusy(false);
    }
  };

  const submitBookNow = async () => {
    if (!token || !bookRow || bookBusy) return;
    if (bookDate.length < 4 || bookDate < todayIso()) {
      setBookError("Choose today or a future date.");
      return;
    }
    if (!selectedRange) {
      setBookError("Choose an available time slot.");
      return;
    }
    if (isSlotPast(bookDate, selectedRange.startTime, bookClock)) {
      setBookTime("");
      setBookEndTime("");
      setBookError("That time slot has already passed. Choose a later time.");
      return;
    }
    setBookBusy(true);
    setBookError("");
    try {
      const requested = await bookPublicRental(token, {
        listingId: bookRow.id,
        date: bookDate,
        time: selectedRange.startTime,
        startTime: selectedRange.startTime,
        endTime: selectedRange.endTime,
        location: location === "Add location" || location === "All locations" ? "" : location
      });
      const bookedTitle = requested.booking?.title || bookRow.title;
      const summary = `${bookedTitle} requested for ${isoToDisplayDate(bookDate)} (${selectedRange.startTime} – ${selectedRange.endTime}). Pay within 30 minutes after the provider approves.`;
      setBookRow(null);
      setBookNotice(summary);
      if (Platform.OS !== "web") {
        Alert.alert(
          "Booking requested",
          summary,
          [
            { text: "Done", style: "cancel" },
            {
              text: "My Bookings",
              onPress: () => {
                if (navigationRef.isReady()) {
                  navigationRef.navigate("Main", {
                    screen: "Search",
                    params: { focusBookings: true, focusTitle: bookedTitle, navNonce: Date.now() }
                  });
                }
              }
            }
          ]
        );
      }
    } catch (err) {
      setBookError(err instanceof Error ? err.message : "Could not submit booking request.");
    } finally {
      setBookBusy(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoadingLive(true);
      void getRentalCart()
        .then((lines) => {
          if (active) setCartCount(lines.reduce((sum, line) => sum + line.quantity, 0));
        })
        .catch(() => undefined);
      void (async () => {
        let activeLat = routeLat;
        let activeLng = routeLng;
        let activeLabel = routeLocation;
        if (activeLat == null || activeLng == null) {
          const saved = await readRentalPlace().catch(() => null);
          if (saved && saved.lat != null && saved.lng != null) {
            activeLat = saved.lat;
            activeLng = saved.lng;
            activeLabel = saved.label || activeLabel;
          }
        }
        if (!active) return;
        setResolvedPlace({ label: activeLabel, lat: activeLat, lng: activeLng });
        if (activeLat == null || activeLng == null) {
          setLiveItems([]);
          setLoadingLive(false);
          return;
        }
        try {
          const data = await fetchRentalListings(token, {
            lat: activeLat,
            lng: activeLng,
            radiusKm: MAX_RENTAL_RADIUS_KM,
            requireLocation: true
          });
          if (!active) return;
          const approved = (data.listings || []).filter(
            (row) => String(row.status || "").toLowerCase() === "approved"
          );
          setLiveItems(filterRentalsWithinRadius(approved, MAX_RENTAL_RADIUS_KM).map(liveListingToCatalog));
        } catch {
          if (active) setLiveItems([]);
        } finally {
          if (active) setLoadingLive(false);
        }
      })();
      return () => {
        active = false;
      };
    }, [routeLat, routeLng, routeLocation, token])
  );

  useEffect(() => {
    if (!focusListingId || !liveItems.length) return;
    if (focusedListingRef.current === focusListingId) return;
    const match = liveItems.find((item) => item.id === focusListingId);
    if (!match) return;
    focusedListingRef.current = focusListingId;
    if (autoBook && !ownListing(match) && Number.isFinite(match.price) && match.price >= 1) {
      openBookNowModal(match);
      return;
    }
    setSelected(match);
    setOption(match.options[0] ?? "");
  }, [autoBook, focusListingId, liveItems]);

  useEffect(() => {
    const next =
      routeSub && subs.some((item) => item.id === routeSub) ? routeSub : "";
    setActiveSub(next);
    if (!focusListingId) setSelected(null);
  }, [category?.id, focusListingId, routeSub]);

  const items = useMemo(() => {
    if (!category) return liveItems;
    return liveItems.filter((item) => item.categoryId === category.id && (!activeSub || item.subCategoryId === activeSub));
  }, [activeSub, category, liveItems]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of liveItems) {
      counts[item.categoryId] = (counts[item.categoryId] ?? 0) + 1;
    }
    return counts;
  }, [liveItems]);

  const cols = width >= 720 ? 3 : 2;
  const gridPad = 16;
  const gridGap = 10;
  const cardWidth = Math.floor((width - gridPad * 2 - gridGap * (cols - 1)) / cols);
  const rows = useMemo(() => {
    const groups: { id: string; items: RentalCatalogItem[] }[] = [];
    for (let index = 0; index < items.length; index += cols) {
      groups.push({ id: items[index].id, items: items.slice(index, index + cols) });
    }
    return groups;
  }, [cols, items]);

  const ownListing = (item: RentalCatalogItem) =>
    Number(item.providerUserId) > 0 && Number(item.providerUserId) === Number(user?.id);

  const openItem = (item: RentalCatalogItem, _startQty: number, preferredOption?: string) => {
    setSelected(item);
    setOption(preferredOption || item.options[0] || "");
  };

  const bookSelected = () => {
    if (!selected) return;
    setSelected(null);
    navigateToRentalCart(location);
  };

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} accessibilityLabel="Back">
          <Image source={BACK_ICON} style={styles.backIcon} resizeMode="contain" />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {category ? category.title : "All rentals"}
        </Text>
      </View>

      {bookNotice ? (
        <View style={styles.bookNoticeBanner}>
          <Ionicons name="checkmark-circle" size={18} color={APP_LIME} />
          <View style={{ flex: 1 }}>
            <Text style={styles.bookNoticeText}>{bookNotice}</Text>
            <Pressable
              style={{ marginTop: 4 }}
              onPress={() => {
                setBookNotice("");
                if (navigationRef.isReady()) {
                  navigationRef.navigate("Main", {
                    screen: "Search",
                    params: { focusBookings: true, navNonce: Date.now() }
                  });
                }
              }}
            >
              <Text style={styles.bookNoticeLink}>Track in My Bookings →</Text>
            </Pressable>
          </View>
          <Pressable onPress={() => setBookNotice("")} hitSlop={8}>
            <Ionicons name="close" size={16} color={APP_TEXT_MUTED} />
          </Pressable>
        </View>
      ) : null}

      {!category ? (
        <ScrollView contentContainerStyle={styles.allList}>
          {RENTAL_CATEGORIES.map((item) => {
            const cover = RENTAL_CATALOG_SUBS[item.id]?.[0];
            const count = categoryCounts[item.id] ?? 0;
            return (
              <Pressable key={item.id} style={styles.allRow} onPress={() => navigateToRentalCategory(item.id, location, { lat: nearLat, lng: nearLng })}>
                {cover ? <Image source={cover.image} style={styles.allImage} resizeMode="contain" /> : null}
                <View style={styles.allText}>
                  <View style={styles.allTitleRow}>
                    <Text style={styles.allTitle}>{item.title}</Text>
                    {count > 0 ? (
                      <View style={styles.allCountPill}>
                        <Text style={styles.allCountText}>{count} available</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.allBlurb}>{item.blurb}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={APP_TEXT_MUTED} />
              </Pressable>
            );
          })}
          {rows.length > 0 ? (
            <>
              <Text style={styles.allListingsHeading}>All Approved Rentals ({liveItems.length})</Text>
              {rows.map((row) => (
                <View key={row.id} style={styles.gridRow}>
                  {row.items.map((cardItem) => (
                    <View key={cardItem.id} style={{ width: cardWidth }}>
                      <RentalCard
                        item={cardItem}
                        isOwn={ownListing(cardItem)}
                        onOpen={(chosen) => openItem(cardItem, 0, chosen)}
                        onAdd={() => openBookNowModal(cardItem)}
                      />
                    </View>
                  ))}
                </View>
              ))}
            </>
          ) : null}
        </ScrollView>
      ) : (
        <View style={styles.body}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.subBar}
            contentContainerStyle={styles.subBarContent}
          >
            <Pressable
              style={styles.sidePress}
              onPress={() => setActiveSub("")}
              accessibilityRole="button"
              accessibilityState={{ selected: activeSub === "" }}
            >
              <View style={[styles.sideCard, activeSub === "" ? styles.sideCardOn : null]}>
                <Ionicons name="apps-outline" size={16} color={activeSub === "" ? APP_LIME : APP_TEXT} />
                <Text style={[styles.sideLabel, activeSub === "" ? styles.sideLabelOn : null]} numberOfLines={1}>
                  All
                </Text>
              </View>
            </Pressable>
            {subs.map((sub) => (
              <SideItem key={sub.id} sub={sub} active={sub.id === activeSub} onPress={() => setActiveSub(sub.id)} />
            ))}
          </ScrollView>
          <ScrollView contentContainerStyle={styles.grid} showsVerticalScrollIndicator={false}>
            {loadingLive ? <Text style={styles.emptyLive}>Loading approved listings…</Text> : null}
            {!loadingLive && items.length === 0 ? (
              <View style={styles.emptyCard}>
                <Ionicons name="construct-outline" size={26} color={APP_LIME} />
                <Text style={styles.emptyTitle}>
                  {nearLat == null || nearLng == null
                    ? "Location required"
                    : "No equipment near you"}
                </Text>
                <Text style={styles.emptyLive}>
                  {nearLat == null || nearLng == null
                    ? "Allow location access or choose your farm location in Rentals to view nearby equipment."
                    : `Approved rentals near ${location} will appear here automatically.`}
                </Text>
              </View>
            ) : null}
            {rows.map((row) => (
              <View key={row.id} style={styles.gridRow}>
                {row.items.map((cardItem) => (
                  <View key={cardItem.id} style={{ width: cardWidth }}>
                    <RentalCard
                      item={cardItem}
                      isOwn={ownListing(cardItem)}
                      onOpen={(chosen) => openItem(cardItem, 0, chosen)}
                      onAdd={() => openBookNowModal(cardItem)}
                    />
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      <RentalSheet
        item={selected}
        isOwn={selected ? ownListing(selected) : false}
        location={location}
        categoryTitle={category?.title ?? ""}
        option={option}
        cartCount={cartCount}
        onClose={() => setSelected(null)}
        onOption={setOption}
        onBook={bookSelected}
        onRequestSlot={() => {
          if (selected) openBookNowModal(selected);
        }}
      />

      <Modal visible={Boolean(bookRow)} transparent animationType="slide" onRequestClose={() => setBookRow(null)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={styles.sheetDismiss} onPress={() => setBookRow(null)} />
          {bookRow ? (
            <View style={styles.bookModal}>
              <View style={styles.bookModalHead}>
                <View style={{ flex: 1 }}>
                  <View style={styles.modeBadgeRow}>
                    <View
                      style={[
                        styles.modeBadgePill,
                        effectiveBookMode === "request" ? styles.modeBadgeRequest : styles.modeBadgeInstant
                      ]}
                    >
                      <Ionicons
                        name={effectiveBookMode === "request" ? "time-outline" : "flash"}
                        size={12}
                        color={effectiveBookMode === "request" ? "#fde047" : APP_TEXT_ON_LIME}
                      />
                      <Text
                        style={[
                          styles.modeBadgeText,
                          effectiveBookMode === "request" ? styles.modeBadgeTextRequest : null
                        ]}
                      >
                        {effectiveBookMode === "request" ? "Request Booking" : "Instant Booking"}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.sheetTitle}>Select Date &amp; Time</Text>
                  <Text style={styles.sheetSub} numberOfLines={1}>
                    {bookRow.title} · {bookRow.price > 0 ? rupee(bookRow.price) : "Rate on request"}
                    {bookRow.unitLabel ? ` / ${bookRow.unitLabel}` : ""}
                  </Text>
                </View>
                <Pressable style={styles.bookCloseBtn} onPress={() => setBookRow(null)} accessibilityLabel="Close">
                  <Ionicons name="close" size={20} color={APP_TEXT} />
                </Pressable>
              </View>

              <BookingDateField
                label="Date"
                value={isoToDisplayDate(bookDate)}
                onChange={(val) => {
                  const iso = displayDateToIso(val);
                  if (!iso) return;
                  setBookDate(iso);
                  setBookTime("");
                  setBookEndTime("");
                  setBookError("");
                }}
              />

              <Text style={styles.slotLabel}>Select start time</Text>
              {slotsLoading ? (
                <View style={styles.slotLoadingRow}>
                  <ActivityIndicator size="small" color={APP_LIME} />
                  <Text style={styles.slotHint}>Loading slots…</Text>
                </View>
              ) : bookDate < todayIso() ? (
                <Text style={styles.slotHint}>This date has passed. Choose today or a future date.</Text>
              ) : slotsError ? (
                <View style={styles.slotErrorRow}>
                  <Text style={styles.slotErrorText}>{slotsError}</Text>
                  <Pressable style={styles.slotRetryBtn} onPress={() => setSlotsRetryNonce((n) => n + 1)}>
                    <Text style={styles.slotRetryText}>Retry</Text>
                  </Pressable>
                </View>
              ) : slots.length === 0 ? (
                <Text style={styles.slotHint}>No slots available for this date.</Text>
              ) : (
                <>
                  {slots.every((s) => !s.available || isSlotPast(bookDate, s.time, bookClock)) ? (
                    <Text style={styles.slotHint}>All slots for this date have passed or been booked. Choose another date above.</Text>
                  ) : null}
                  <ScrollView style={styles.slotScroll} contentContainerStyle={styles.slotGrid} showsVerticalScrollIndicator={false}>
                    {slots.map((slot) => {
                      const past = isSlotPast(bookDate, slot.time, bookClock);
                      const disabled = !slot.available || past;
                      const chosen = bookTime === slot.time && !disabled;
                      return (
                        <Pressable
                          key={slot.time}
                          disabled={disabled}
                          onPress={() => {
                            setBookTime(slot.time);
                            setBookEndTime(slot.endTime || slot.time);
                            setBookError("");
                          }}
                          style={[
                            styles.slotChip,
                            chosen ? styles.slotChipOn : null,
                            disabled ? styles.slotChipOff : null
                          ]}
                        >
                          <Text
                            style={[
                              styles.slotChipText,
                              chosen ? styles.slotChipTextOn : null,
                              disabled ? styles.slotChipTextOff : null
                            ]}
                          >
                            {slot.time}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {endOptions.length > 0 ? (
                <View style={{ marginTop: 6, marginBottom: 6 }}>
                  <Text style={styles.slotLabel}>Select end time</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.endSlotRow}>
                    {endOptions.map((slot) => {
                      const val = slot.endTime || slot.time;
                      const chosen = (bookEndTime || endOptions[0]?.endTime || endOptions[0]?.time) === val;
                      return (
                        <Pressable
                          key={val}
                          onPress={() => {
                            setBookEndTime(val);
                            setBookError("");
                          }}
                          style={[styles.slotChip, chosen ? styles.slotChipOn : null]}
                        >
                          <Text style={[styles.slotChipText, chosen ? styles.slotChipTextOn : null]}>{val}</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              ) : null}

              {selectedRange ? (
                <View style={styles.rangeSummaryBox}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rangeSummaryTime}>
                      {selectedRange.startTime} – {selectedRange.endTime} ({selectedRange.durationHours}{" "}
                      {selectedRange.durationHours === 1 ? "hr" : "hrs"})
                    </Text>
                    <Text style={styles.rangeSummaryHint}>
                      {effectiveBookMode === "request"
                        ? "Provider reviews first"
                        : `Held for ${slotsReservationMin} min once you proceed to checkout`}
                    </Text>
                  </View>
                  <Text style={styles.rangeSummaryPrice}>
                    {selectedRange.price > 0 ? rupee(selectedRange.price) : "Rate on request"}
                  </Text>
                </View>
              ) : null}

              <Text style={styles.slotNote}>
                {effectiveBookMode === "request"
                  ? "This item uses Request Booking. Submitting holds the slot until the provider approves (30 min payment window)."
                  : "Adding to cart does not lock the slot yet. All selected slots are reserved atomically when you proceed to payment."}
              </Text>
              {bookError ? <Text style={styles.bookErrorText}>{bookError}</Text> : null}

              <View style={styles.bookActionsRow}>
                <Pressable style={styles.bookCancelBtn} onPress={() => setBookRow(null)}>
                  <Text style={styles.bookCancelText}>Cancel</Text>
                </Pressable>
                {effectiveBookMode === "request" ? (
                  <Pressable
                    style={[styles.bookSubmitBtn, (!selectedRange || bookBusy) ? styles.bookSubmitOff : null]}
                    disabled={!selectedRange || bookBusy}
                    onPress={() => void submitBookNow()}
                  >
                    {bookBusy ? (
                      <ActivityIndicator size="small" color={APP_TEXT_ON_LIME} />
                    ) : (
                      <Text style={styles.bookSubmitText}>Submit booking request</Text>
                    )}
                  </Pressable>
                ) : (
                  <Pressable
                    style={[styles.bookSubmitBtn, (!selectedRange || bookBusy) ? styles.bookSubmitOff : null]}
                    disabled={!selectedRange || bookBusy}
                    onPress={() => void addSelectedToCart()}
                  >
                    {bookBusy ? (
                      <ActivityIndicator size="small" color={APP_TEXT_ON_LIME} />
                    ) : (
                      <Text style={styles.bookSubmitText}>Add to Cart &amp; Pay</Text>
                    )}
                  </Pressable>
                )}
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function SideItem({ sub, active, onPress }: { sub: RentalCatalogSub; active: boolean; onPress: () => void }) {
  return (
    <Pressable style={styles.sidePress} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: active }}>
      <View style={[styles.sideCard, active ? styles.sideCardOn : null]}>
        <Image source={sub.image} style={styles.sideImage} resizeMode="contain" />
        <Text style={[styles.sideLabel, active ? styles.sideLabelOn : null]} numberOfLines={1}>
          {sub.label}
        </Text>
      </View>
    </Pressable>
  );
}

function RentalCard({
  item,
  isOwn = false,
  onOpen,
  onAdd
}: {
  item: RentalCatalogItem;
  isOwn?: boolean;
  onOpen: (chosenOption?: string) => void;
  onAdd: (chosenOption?: string) => void;
}) {
  const [choice, setChoice] = useState(item.options[0] ?? "");

  return (
    <Pressable style={styles.card} onPress={() => onOpen(choice)}>
      <View style={styles.media}>
        <Image source={item.image} style={styles.mediaImage} resizeMode={rentalImageFit(item.image)} />
        {isOwn ? (
          <View style={styles.ownBadge}>
            <Text style={styles.ownBadgeText}>Your Listing</Text>
          </View>
        ) : (
          <Pressable style={styles.addBtn} onPress={() => onAdd(choice)} accessibilityLabel="Add">
            <Ionicons name="add" size={22} color={APP_TEXT_ON_LIME} />
          </Pressable>
        )}
      </View>
      {item.rating > 0 ? (
        <View style={styles.ratingRow}>
          <Ionicons name="star" size={12} color={APP_LIME} />
          <Text style={styles.ratingText}>
            {item.rating} | {item.reviewLabel}
          </Text>
          {item.eta && item.eta !== item.tag ? (
            <>
              <Text style={styles.etaDot}>{"\u2022"}</Text>
              <Text style={styles.eta}>{item.eta}</Text>
            </>
          ) : null}
        </View>
      ) : null}
      <Text style={styles.cardTitle} numberOfLines={1}>
        {item.title}
      </Text>
      {item.verified ? <Text style={styles.verifiedBadge}>Verified</Text> : null}
      <Text style={styles.cardSub} numberOfLines={1}>
        {item.subtitle}
      </Text>
      {item.tag ? (
        <View style={styles.tag}>
          <Text style={styles.tagText}>{item.tag}</Text>
        </View>
      ) : null}
      <View style={styles.pillRow}>
        {item.options.map((value) => {
          const on = value === choice;
          return (
            <Pressable key={value} style={[styles.pill, on ? styles.pillOn : null]} onPress={() => setChoice(value)}>
              <Text style={[styles.pillText, on ? styles.pillTextOn : null]}>{value}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.priceBlock}>
        {item.price > 0 && item.discountPct > 0 ? <Text style={styles.discount}>{item.discountPct}% OFF</Text> : null}
        <View style={styles.priceRow}>
          <Text style={styles.price}>{item.price > 0 ? rupee(item.price) : "Rate on request"}</Text>
          {item.price > 0 && item.mrp > item.price ? <Text style={styles.mrp}>{rupee(item.mrp)}</Text> : null}
        </View>
        {item.price > 0 ? <Text style={styles.unit}>{unitPrice(item)}</Text> : null}
      </View>
    </Pressable>
  );
}

function RentalSheet({
  item,
  isOwn = false,
  location,
  categoryTitle,
  option,
  cartCount,
  onClose,
  onOption,
  onBook,
  onRequestSlot
}: {
  item: RentalCatalogItem | null;
  isOwn?: boolean;
  location: string;
  categoryTitle: string;
  option: string;
  cartCount: number;
  onClose: () => void;
  onOption: (value: string) => void;
  onBook: () => void;
  onRequestSlot: () => void;
}) {
  return (
    <Modal visible={!!item} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={styles.sheetDismiss} onPress={onClose} />
        {item ? (
          <View style={styles.sheet}>
            <Image source={item.image} style={styles.sheetImage} resizeMode={rentalImageFit(item.image)} />
            <View style={styles.sheetTools}>
              <Pressable style={styles.sheetIconBtn} onPress={onClose} accessibilityLabel="Back">
                <Ionicons name="chevron-back" size={22} color={APP_TEXT} />
              </Pressable>
              {!isOwn ? (
                <Pressable style={styles.sheetIconBtn} onPress={onRequestSlot} accessibilityLabel="Book Now">
                  <Ionicons name="calendar-outline" size={18} color={APP_TEXT} />
                </Pressable>
              ) : null}
            </View>
            <View style={styles.sheetBody}>
              <Text style={styles.sheetTitle}>{item.title}</Text>
              {item.verified ? <Text style={styles.verifiedBadge}>Verified</Text> : null}
              <Text style={styles.sheetSub}>{item.subtitle}</Text>
              <Text style={styles.sheetMeta}>
                {categoryTitle} · {location}
              </Text>
              {item.tag ? (
                <View style={styles.tag}>
                  <Text style={styles.tagText}>{item.tag}</Text>
                </View>
              ) : null}
              <View style={styles.sheetOptionRow}>
                {item.options.map((value) => {
                  const on = value === option;
                  return (
                    <Pressable key={value} style={[styles.pill, on ? styles.pillOn : null]} onPress={() => onOption(value)}>
                      <Text style={[styles.pillText, on ? styles.pillTextOn : null]}>{value}</Text>
                    </Pressable>
                  );
                })}
                <View style={styles.sheetPriceSide}>
                  {item.price > 0 && item.discountPct > 0 ? (
                    <Text style={styles.discount}>{item.discountPct}% OFF</Text>
                  ) : null}
                  <View style={styles.priceRow}>
                    <Text style={styles.price}>{item.price > 0 ? rupee(item.price) : "Rate on request"}</Text>
                    {item.price > 0 && item.mrp > item.price ? <Text style={styles.mrp}>{rupee(item.mrp)}</Text> : null}
                  </View>
                  {item.price > 0 ? <Text style={styles.unit}>{unitPrice(item)}</Text> : null}
                </View>
              </View>
              <View style={styles.offerRow}>
                <Ionicons name="pricetag" size={16} color={APP_LIME} />
                <Text style={styles.offerText}>Booking mode</Text>
                <Text style={styles.offerValue}>
                  {item.bookingMode === "request" ? "Provider approval" : "Instant booking"}
                </Text>
              </View>
              {isOwn ? (
                <View style={styles.ownNotice}>
                  <Ionicons name="information-circle-outline" size={18} color={APP_LIME} />
                  <Text style={styles.ownNoticeText}>
                    This is your own listing. Other farmers can book it from here.
                  </Text>
                </View>
              ) : (
                <View style={styles.sheetActionPair}>
                  <Pressable style={styles.cartOutlineBtn} onPress={onBook}>
                    <Text style={styles.cartOutlineText}>View Cart</Text>
                    <Text style={styles.cartOutlineCount}>
                      {cartCount > 0 ? `${cartCount} slot${cartCount === 1 ? "" : "s"} in cart` : "Checkout empty"}
                    </Text>
                  </Pressable>
                  <Pressable style={styles.bookNowPrimaryBtn} onPress={onRequestSlot}>
                    <Text style={styles.bookText}>
                      {item.bookingMode === "request" ? "Request Booking" : "Select Date & Time"}
                    </Text>
                    <Text style={styles.bookCount}>
                      {item.bookingMode === "request" ? "Pay after approval (30m)" : "Instant confirmation"}
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  backIcon: { width: 28, height: 28 },
  headerTitle: { color: APP_TEXT, fontSize: 18, fontWeight: "800", flex: 1 },
  allList: { padding: 16, paddingBottom: 32 },
  allRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 16,
    padding: 12,
    marginBottom: 10
  },
  allImage: { width: 64, height: 64, borderRadius: 12, backgroundColor: "#15251a" },
  allText: { flex: 1 },
  allTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  allTitle: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  verifiedBadge: {
    alignSelf: "flex-start",
    marginTop: 4,
    color: "#111",
    backgroundColor: APP_LIME,
    overflow: "hidden",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    fontSize: 11,
    fontWeight: "800"
  },
  allCountPill: {
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.35)",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2
  },
  allCountText: { color: APP_LIME, fontSize: 10, fontWeight: "800" },
  allListingsHeading: { color: APP_TEXT, fontSize: 17, fontWeight: "800", marginTop: 14, marginBottom: 10 },
  allBlurb: { color: APP_TEXT_MUTED, fontSize: 12, lineHeight: 17, marginTop: 2 },
  body: { flex: 1 },
  subBar: { flexGrow: 0, marginBottom: 8 },
  subBarContent: { paddingHorizontal: 16, gap: 8, paddingVertical: 4 },
  sidePress: {},
  sideCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  sideCardOn: {
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    borderColor: APP_LIME
  },
  sideLabel: { color: APP_TEXT, fontSize: 13, fontWeight: "700" },
  sideLabelOn: { color: APP_LIME, fontWeight: "800" },
  sideImage: { width: 26, height: 22 },
  grid: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 28 },
  emptyCard: {
    marginTop: 12,
    borderRadius: 18,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 22,
    alignItems: "center",
    gap: 8
  },
  emptyTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800", textAlign: "center" },
  emptyLive: { color: APP_TEXT_MUTED, fontSize: 13, lineHeight: 18, textAlign: "center" },
  gridRow: { flexDirection: "row", gap: 10, marginBottom: 10 },
  card: {
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 16,
    padding: 10
  },
  media: { height: 124, borderRadius: 12, overflow: "hidden", marginBottom: 8, backgroundColor: "#15251a" },
  mediaImage: { width: "100%", height: "100%" },
  addBtn: {
    position: "absolute",
    right: 6,
    bottom: 6,
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  ownBadge: {
    position: "absolute",
    right: 6,
    bottom: 6,
    borderRadius: 999,
    backgroundColor: "rgba(18, 20, 18, 0.88)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.45)",
    paddingHorizontal: 8,
    paddingVertical: 4
  },
  ownBadgeText: {
    color: APP_LIME,
    fontSize: 10,
    fontWeight: "800"
  },
  ownNotice: {
    marginTop: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(201, 255, 53, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.3)",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  ownNoticeText: {
    flex: 1,
    color: APP_TEXT,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 18
  },
  ratingRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  ratingText: { color: APP_TEXT, fontSize: 10, fontWeight: "700" },
  etaDot: { color: APP_TEXT_MUTED, fontSize: 10 },
  eta: { color: APP_TEXT_MUTED, fontSize: 10, fontWeight: "600" },
  cardTitle: { color: APP_TEXT, fontSize: 13, fontWeight: "800", marginTop: 4 },
  cardSub: { color: APP_TEXT_MUTED, fontSize: 10, marginTop: 2 },
  tag: { alignSelf: "flex-start", marginTop: 6, backgroundColor: APP_LIME, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  tagText: { color: APP_TEXT_ON_LIME, fontSize: 9, fontWeight: "800" },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 8 },
  pill: { borderRadius: 6, borderWidth: 1, borderColor: "rgba(201,255,53,0.35)", paddingHorizontal: 7, paddingVertical: 4 },
  pillOn: { backgroundColor: "rgba(201,255,53,0.16)", borderColor: APP_LIME },
  pillText: { color: APP_TEXT_MUTED, fontSize: 9, fontWeight: "700" },
  pillTextOn: { color: APP_LIME },
  priceBlock: { marginTop: 8 },
  discount: { color: APP_TEXT, fontSize: 10, fontWeight: "700" },
  priceRow: { flexDirection: "row", alignItems: "baseline", gap: 6, marginTop: 2 },
  price: { color: APP_LIME, fontSize: 16, fontWeight: "800" },
  mrp: { color: APP_TEXT_MUTED, fontSize: 11, textDecorationLine: "line-through" },
  unit: { color: APP_TEXT_MUTED, fontSize: 9, marginTop: 2 },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  sheetDismiss: { flex: 1 },
  sheet: { backgroundColor: "#1a1a1a", borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: "hidden", maxHeight: "92%" },
  sheetImage: { width: "100%", height: 220, backgroundColor: "#102117" },
  sheetTools: {
    position: "absolute",
    top: 12,
    left: 12,
    right: 12,
    flexDirection: "row",
    justifyContent: "space-between"
  },
  sheetIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center"
  },
  sheetBody: { padding: 16, paddingBottom: 22 },
  sheetTitle: { color: APP_TEXT, fontSize: 22, fontWeight: "800" },
  sheetSub: { color: APP_TEXT_MUTED, fontSize: 13, marginTop: 4 },
  sheetMeta: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2 },
  sheetOptionRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 14 },
  sheetPriceSide: { minWidth: 100 },
  stepper: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#2a2a2a",
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 6
  },
  stepGlyph: { color: APP_LIME, fontSize: 18, fontWeight: "800" },
  stepCount: { color: APP_TEXT, fontSize: 14, fontWeight: "800", minWidth: 12, textAlign: "center" },
  sheetAdd: { marginLeft: "auto", backgroundColor: APP_LIME, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 8 },
  sheetAddText: { color: APP_TEXT_ON_LIME, fontWeight: "800" },
  offerRow: {
    marginTop: 16,
    backgroundColor: "#242424",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  offerText: { color: APP_TEXT, fontSize: 13, fontWeight: "700", flex: 1 },
  offerValue: { color: APP_LIME, fontSize: 13, fontWeight: "800" },
  bookBtn: { marginTop: 14, backgroundColor: APP_LIME, borderRadius: 24, alignItems: "center", paddingVertical: 10 },
  bookText: { color: APP_TEXT_ON_LIME, fontSize: 16, fontWeight: "800" },
  bookCount: { color: APP_TEXT_ON_LIME, fontSize: 11, fontWeight: "600" },
  sheetActionPair: { flexDirection: "row", gap: 10, marginTop: 14 },
  cartOutlineBtn: {
    flex: 1,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.45)",
    backgroundColor: "#242424",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10
  },
  cartOutlineText: { color: APP_LIME, fontSize: 14, fontWeight: "800" },
  cartOutlineCount: { color: APP_TEXT_MUTED, fontSize: 11, fontWeight: "600" },
  bookNowPrimaryBtn: {
    flex: 1.35,
    backgroundColor: APP_LIME,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10
  },
  bookModal: {
    backgroundColor: "#1a1a1a",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    paddingBottom: 26,
    maxHeight: "90%"
  },
  bookModalHead: { flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 14 },
  bookCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#2b2f2b",
    alignItems: "center",
    justifyContent: "center"
  },
  slotLabel: { color: APP_TEXT, fontSize: 15, fontWeight: "800", marginBottom: 8 },
  slotLoadingRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 10 },
  slotHint: { color: APP_TEXT_MUTED, fontSize: 13, marginBottom: 10 },
  slotErrorRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10 },
  slotErrorText: { flex: 1, color: "#fca5a5", fontSize: 13, fontWeight: "600" },
  slotRetryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: APP_LIME,
    paddingHorizontal: 12,
    paddingVertical: 5
  },
  slotRetryText: { color: APP_LIME, fontSize: 12, fontWeight: "800" },
  slotScroll: { maxHeight: 170, marginBottom: 8 },
  slotGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  slotChip: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#242824",
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  slotChipOn: { backgroundColor: APP_LIME, borderColor: APP_LIME },
  slotChipOff: { opacity: 0.35 },
  slotChipText: { color: APP_TEXT, fontSize: 12, fontWeight: "700" },
  slotChipTextOn: { color: APP_TEXT_ON_LIME, fontWeight: "800" },
  slotChipTextOff: { color: APP_TEXT_MUTED },
  slotNote: { color: APP_TEXT_MUTED, fontSize: 12, lineHeight: 17, marginTop: 6 },
  bookErrorText: { color: "#fca5a5", fontSize: 13, fontWeight: "700", marginTop: 8 },
  bookActionsRow: { flexDirection: "row", gap: 10, marginTop: 14 },
  bookCancelBtn: {
    flex: 1,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#242824",
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center"
  },
  bookCancelText: { color: APP_TEXT, fontSize: 14, fontWeight: "700" },
  bookSubmitBtn: {
    flex: 1.7,
    borderRadius: 999,
    backgroundColor: APP_LIME,
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12
  },
  bookSubmitOff: { opacity: 0.45 },
  bookSubmitText: { color: APP_TEXT_ON_LIME, fontSize: 14, fontWeight: "800" },
  bookNoticeBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "rgba(201, 255, 53, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.35)"
  },
  bookNoticeText: { color: APP_TEXT, fontSize: 12, lineHeight: 17, fontWeight: "600" },
  bookNoticeLink: { color: APP_LIME, fontSize: 12, fontWeight: "800" },
  modeBadgeRow: { flexDirection: "row", marginBottom: 6 },
  modeBadgePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  modeBadgeInstant: { backgroundColor: APP_LIME },
  modeBadgeRequest: {
    backgroundColor: "rgba(250, 204, 21, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(250, 204, 21, 0.45)"
  },
  modeBadgeText: { color: APP_TEXT_ON_LIME, fontSize: 11, fontWeight: "800" },
  modeBadgeTextRequest: { color: "#fde047" },
  endSlotRow: { gap: 8, paddingVertical: 2 },
  rangeSummaryBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "rgba(201, 255, 53, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.3)"
  },
  rangeSummaryTime: { color: APP_TEXT, fontSize: 13, fontWeight: "800" },
  rangeSummaryHint: { color: APP_TEXT_MUTED, fontSize: 11, marginTop: 2 },
  rangeSummaryPrice: { color: APP_LIME, fontSize: 16, fontWeight: "800" }
});
