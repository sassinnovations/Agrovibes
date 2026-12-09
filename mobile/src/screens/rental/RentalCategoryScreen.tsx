import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Image, type ImageSourcePropType, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../auth/AuthContext";
import type { RootStackParamList } from "../../navigation/rootStackTypes";
import { fetchRentalListings } from "../../services/api";
import { navigateToRentalCart, navigateToRentalCategory } from "../../navigation/navigationRef";
import { useAndroidNestedStackBack } from "../../navigation/useAndroidScreenBack";
import { APP_BLACK, APP_LIME, APP_SURFACE, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../theme/appColors";
import { portalCategoryForListing, RENTAL_CATEGORIES, rentalCategoryById } from "./rentalCategories";
import { RENTAL_CATALOG_SUBS, rentalSubCategoryForListing, type RentalCatalogItem, type RentalCatalogSub } from "./rentalCatalog";
import { addRentalCartLine, setRentalCartLine } from "./rentalCart";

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

function rememberCartItem(item: RentalCatalogItem, categoryTitle: string) {
  return addRentalCartLine({
    listingId: item.id,
    title: item.title,
    category: categoryTitle,
    option: item.options[0] || item.unitLabel,
    quantity: 1,
    unitPrice: item.price,
    unitLabel: item.unitLabel,
    mrp: item.mrp,
    imageUrl: listingImageUrl(item)
  });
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
  locationLabel?: string | null;
  distanceKm?: number | string | null;
  providerUserId?: number | null;
}): RentalCatalogItem {
  const categoryId = portalCategoryForListing(row.category, row.title);
  const cover = RENTAL_CATALOG_SUBS[categoryId]?.[0];
  const provider = row.providerName?.trim();
  const distance = Number(row.distanceKm);
  const place = row.locationLabel?.trim();
  const away = Number.isFinite(distance) ? `${distance} km away` : "";
  const price = Number(String(row.dailyRate ?? "").replace(/[^0-9.]/g, "")) || 0;
  const uploaded = String(row.imageUrl || "").trim();
  return {
    id: String(row.id),
    categoryId,
    subCategoryId: rentalSubCategoryForListing(row.category, row.title, categoryId),
    title: row.title,
    subtitle: [row.category, row.channel, provider, place, away].filter(Boolean).join(" · "),
    detail: `${row.title} is an approved Cropvibe listing.`,
    rating: 0,
    reviewLabel: "New",
    eta: "Approved",
    tag: "Approved",
    options: ["Book"],
    discountPct: 0,
    price,
    mrp: price,
    unitLabel: row.rateUnit || "Booking",
    image: uploaded ? { uri: uploaded } : cover?.image ?? RENTAL_CATALOG_SUBS.machinery[0].image,
    providerUserId: row.providerUserId ?? null
  };
}

export function RentalCategoryScreen() {
  useAndroidNestedStackBack();
  const { token, user } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "RentalCategory">>();
  const location = route.params?.location || "Telangana";
  const nearLat = Number.isFinite(Number(route.params?.lat)) ? Number(route.params?.lat) : Number(user?.locationLat);
  const nearLng = Number.isFinite(Number(route.params?.lng)) ? Number(route.params?.lng) : Number(user?.locationLng);
  const category = rentalCategoryById(route.params?.categoryId || "");
  const routeSub = String(route.params?.sub || "").trim();
  const { width } = useWindowDimensions();
  const subs = category ? RENTAL_CATALOG_SUBS[category.id] ?? [] : [];
  const [activeSub, setActiveSub] = useState(() => {
    if (routeSub && subs.some((item) => item.id === routeSub)) return routeSub;
    return subs[0]?.id ?? "";
  });
  const [selected, setSelected] = useState<RentalCatalogItem | null>(null);
  const [option, setOption] = useState("");
  const [quantity, setQuantity] = useState(0);
  const [liveItems, setLiveItems] = useState<RentalCatalogItem[]>([]);
  const [loadingLive, setLoadingLive] = useState(true);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoadingLive(true);
      void fetchRentalListings(token, { lat: nearLat, lng: nearLng })
        .then((data) => {
          if (!active) return;
          const approved = (data.listings || []).filter((row) => String(row.status || "").toLowerCase() === "approved");
          setLiveItems(approved.map(liveListingToCatalog));
        })
        .catch(() => {
          if (active) setLiveItems([]);
        })
        .finally(() => {
          if (active) setLoadingLive(false);
        });
      return () => {
        active = false;
      };
    }, [nearLat, nearLng, token])
  );

  useEffect(() => {
    const next =
      routeSub && subs.some((item) => item.id === routeSub) ? routeSub : subs[0]?.id ?? "";
    setActiveSub(next);
    setSelected(null);
  }, [category?.id, routeSub]);

  const items = useMemo(() => {
    if (!category) return [];
    return liveItems.filter((item) => item.categoryId === category.id && (!activeSub || item.subCategoryId === activeSub));
  }, [activeSub, category, liveItems]);

  const mainWidth = width - SIDEBAR_W;
  const cardWidth = Math.floor((mainWidth - 16 - 8) / 2);
  const rows = useMemo(() => {
    const pairs: { id: string; left: RentalCatalogItem; right?: RentalCatalogItem }[] = [];
    for (let index = 0; index < items.length; index += 2) {
      pairs.push({ id: items[index].id, left: items[index], right: items[index + 1] });
    }
    return pairs;
  }, [items]);

  const ownListing = (item: RentalCatalogItem) =>
    Number(item.providerUserId) > 0 && Number(item.providerUserId) === Number(user?.id);

  const openItem = (item: RentalCatalogItem, startQty: number) => {
    setSelected(item);
    setOption(item.options[0] ?? "");
    setQuantity(startQty);
  };

  const bookSelected = () => {
    if (!selected) return;
    if (Number(selected.providerUserId) > 0 && Number(selected.providerUserId) === Number(user?.id)) return;
    const item = selected;
    const chosen = option || item.options[0] || item.unitLabel;
    const count = Math.max(quantity, 1);
    void setRentalCartLine({
      listingId: item.id,
      title: item.title,
      category: category?.title || item.title,
      option: chosen,
      quantity: count,
      unitPrice: item.price,
      unitLabel: item.unitLabel,
      mrp: item.mrp,
      imageUrl: listingImageUrl(item)
    }).then(() => {
      setSelected(null);
      navigateToRentalCart(location);
    });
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

      {!category ? (
        <ScrollView contentContainerStyle={styles.allList}>
          {RENTAL_CATEGORIES.map((item) => {
            const cover = RENTAL_CATALOG_SUBS[item.id]?.[0];
            return (
              <Pressable key={item.id} style={styles.allRow} onPress={() => navigateToRentalCategory(item.id, location, { lat: nearLat, lng: nearLng })}>
                {cover ? <Image source={cover.image} style={styles.allImage} resizeMode="contain" /> : null}
                <View style={styles.allText}>
                  <Text style={styles.allTitle}>{item.title}</Text>
                  <Text style={styles.allBlurb}>{item.blurb}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={APP_TEXT_MUTED} />
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.body}>
          <ScrollView style={styles.sidebar} showsVerticalScrollIndicator={false}>
            {subs.map((sub) => (
              <SideItem key={sub.id} sub={sub} active={sub.id === activeSub} onPress={() => setActiveSub(sub.id)} />
            ))}
          </ScrollView>
          <ScrollView contentContainerStyle={styles.grid} showsVerticalScrollIndicator={false}>
            {loadingLive ? <Text style={styles.emptyLive}>Loading approved listings…</Text> : null}
            {!loadingLive && items.length === 0 ? (
              <Text style={styles.emptyLive}>
                No approved listings in this category yet. A listing shows here after admin approves it.
              </Text>
            ) : null}
            {rows.map((row) => (
              <View key={row.id} style={styles.gridRow}>
                <View style={{ width: cardWidth }}>
                  <RentalCard
                    item={row.left}
                    onOpen={() => openItem(row.left, 0)}
                    onAdd={() => {
                      if (ownListing(row.left)) return;
                      if (category) void rememberCartItem(row.left, category.title);
                      openItem(row.left, 1);
                    }}
                  />
                </View>
                {row.right ? (
                  <View style={{ width: cardWidth }}>
                    <RentalCard
                      item={row.right}
                      onOpen={() => {
                        if (row.right) openItem(row.right, 0);
                      }}
                      onAdd={() => {
                        if (!row.right || ownListing(row.right)) return;
                        if (category) void rememberCartItem(row.right, category.title);
                        openItem(row.right, 1);
                      }}
                    />
                  </View>
                ) : null}
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      <RentalSheet
        item={selected}
        location={location}
        categoryTitle={category?.title ?? ""}
        option={option}
        quantity={quantity}
        onClose={() => setSelected(null)}
        onOption={setOption}
        onChangeQty={setQuantity}
        onBook={bookSelected}
      />
    </SafeAreaView>
  );
}

function SideItem({ sub, active, onPress }: { sub: RentalCatalogSub; active: boolean; onPress: () => void }) {
  return (
    <Pressable style={styles.sidePress} onPress={onPress}>
      <View style={[styles.sideCard, active ? styles.sideCardOn : null]}>
        <Text style={[styles.sideLabel, active ? styles.sideLabelOn : null]} numberOfLines={1}>
          {sub.label}
        </Text>
        <Image source={sub.image} style={styles.sideImage} resizeMode="contain" />
      </View>
    </Pressable>
  );
}

function RentalCard({
  item,
  onOpen,
  onAdd
}: {
  item: RentalCatalogItem;
  onOpen: () => void;
  onAdd: () => void;
}) {
  const [choice, setChoice] = useState(item.options[0] ?? "");

  return (
    <Pressable style={styles.card} onPress={onOpen}>
      <View style={styles.media}>
        <Image source={item.image} style={styles.mediaImage} resizeMode={rentalImageFit(item.image)} />
        <Pressable style={styles.addBtn} onPress={onAdd} accessibilityLabel="Add">
          <Ionicons name="add" size={22} color={APP_TEXT_ON_LIME} />
        </Pressable>
      </View>
      <View style={styles.ratingRow}>
        {item.rating > 0 ? (
          <>
            <Ionicons name="star" size={12} color={APP_LIME} />
            <Text style={styles.ratingText}>
              {item.rating} | {item.reviewLabel}
            </Text>
            <Text style={styles.etaDot}>{"\u2022"}</Text>
          </>
        ) : null}
        <Text style={styles.eta}>{item.eta || "Approved"}</Text>
      </View>
      <Text style={styles.cardTitle} numberOfLines={1}>
        {item.title}
      </Text>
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
  location,
  categoryTitle,
  option,
  quantity,
  onClose,
  onOption,
  onChangeQty,
  onBook
}: {
  item: RentalCatalogItem | null;
  location: string;
  categoryTitle: string;
  option: string;
  quantity: number;
  onClose: () => void;
  onOption: (value: string) => void;
  onChangeQty: (value: number) => void;
  onBook: () => void;
}) {
  const count = Math.max(quantity, 0);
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
              <Pressable style={styles.sheetIconBtn} onPress={onBook} accessibilityLabel="Book">
                <Ionicons name="calendar-outline" size={18} color={APP_TEXT} />
              </Pressable>
            </View>
            <View style={styles.sheetBody}>
              <Text style={styles.sheetTitle}>{item.title}</Text>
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
                {count > 0 ? (
                  <View style={styles.stepper}>
                    <Pressable onPress={() => onChangeQty(count - 1)} hitSlop={8}>
                      <Text style={styles.stepGlyph}>−</Text>
                    </Pressable>
                    <Text style={styles.stepCount}>{count}</Text>
                    <Pressable onPress={() => onChangeQty(count + 1)} hitSlop={8}>
                      <Text style={styles.stepGlyph}>+</Text>
                    </Pressable>
                  </View>
                ) : (
                  <Pressable style={styles.sheetAdd} onPress={() => onChangeQty(1)}>
                    <Text style={styles.sheetAddText}>Add</Text>
                  </Pressable>
                )}
              </View>
              <View style={styles.offerRow}>
                <Ionicons name="pricetag" size={16} color={APP_LIME} />
                <Text style={styles.offerText}>Payment offers</Text>
                <Text style={styles.offerValue}>{item.discountPct > 0 ? `${rupee(item.mrp - item.price)} OFF` : "Available"}</Text>
              </View>
              <Pressable style={styles.bookBtn} onPress={onBook}>
                <Text style={styles.bookText}>View Cart</Text>
                <Text style={styles.bookCount}>
                  {Math.max(count, 1)} {Math.max(count, 1) === 1 ? item.unitLabel.toLowerCase() : `${item.unitLabel.toLowerCase()}s`}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: APP_BLACK },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  backIcon: { width: 28, height: 28 },
  headerTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "700", flex: 1 },
  allList: { padding: 16, paddingBottom: 32 },
  allRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: APP_SURFACE,
    borderRadius: 14,
    padding: 10,
    marginBottom: 10
  },
  allImage: { width: 64, height: 64, borderRadius: 10, backgroundColor: "#173024" },
  allText: { flex: 1 },
  allTitle: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  allBlurb: { color: APP_TEXT_MUTED, fontSize: 12, lineHeight: 17, marginTop: 2 },
  body: { flex: 1, flexDirection: "row" },
  sidebar: { width: SIDEBAR_W, paddingLeft: 16, paddingTop: 8 },
  sidePress: { width: SIDE_CARD_W, marginBottom: 10 },
  sideCard: { width: SIDE_CARD_W, alignItems: "center", paddingTop: 6, paddingHorizontal: 4, minHeight: 72 },
  sideCardOn: {
    height: SIDE_CARD_H,
    backgroundColor: TILE_BG,
    borderRadius: 8,
    borderBottomWidth: 4,
    borderBottomColor: "#C9FF35B2"
  },
  sideLabel: { color: APP_TEXT, fontSize: 11, fontWeight: "700", textAlign: "center" },
  sideLabelOn: { color: APP_LIME },
  sideImage: { width: 58, height: 46, marginTop: 4 },
  grid: { paddingHorizontal: 8, paddingBottom: 28 },
  emptyLive: { color: APP_TEXT_MUTED, fontSize: 13, lineHeight: 18, padding: 16 },
  gridRow: { flexDirection: "row", justifyContent: "space-between", gap: 8, marginBottom: 8 },
  card: { backgroundColor: TILE_BG, borderRadius: 12, padding: 8 },
  media: { height: 110, borderRadius: 10, overflow: "hidden", marginBottom: 8, backgroundColor: "#173024" },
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
  bookCount: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "600" }
});
