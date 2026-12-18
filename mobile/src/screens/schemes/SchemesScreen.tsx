import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../auth/AuthContext";
import {
  GOV_SCHEME_CATEGORIES,
  GOV_SCHEMES,
  isSchemeLikelyRelevant,
  searchGovSchemes,
  type GovScheme,
  type GovSchemeCategory
} from "../../data/govSchemes";
import { useLanguage } from "../../localization/LanguageContext";
import { useAndroidScreenBack } from "../../navigation/useAndroidScreenBack";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../theme/appColors";
import { SchemeDetailView } from "./SchemeDetailScreen";
import { readSavedSchemeIds, writeSavedSchemeIds } from "./schemeStore";

type TabId = "relevant" | "browse" | "mine";

const CATEGORY_ICONS: Record<GovSchemeCategory | "all", keyof typeof Ionicons.glyphMap> = {
  all: "grid-outline",
  income: "cash-outline",
  insurance: "shield-checkmark-outline",
  mechanisation: "construct-outline",
  irrigation: "water-outline",
  credit: "card-outline",
  soil: "leaf-outline",
  market: "storefront-outline",
  pension: "umbrella-outline",
  development: "trending-up-outline",
  advisory: "chatbubbles-outline"
};

export function SchemesScreen() {
  const navigation = useNavigation();
  const { user } = useAuth();
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<TabId>("browse");
  const [filter, setFilter] = useState<GovSchemeCategory | "all">("all");
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<GovScheme | null>(null);

  const onBack = useCallback(() => {
    if (selected) {
      setSelected(null);
      return true;
    }
    navigation.goBack();
    return true;
  }, [navigation, selected]);

  useAndroidScreenBack(onBack);

  useEffect(() => {
    void readSavedSchemeIds().then(setSavedIds);
  }, [selected]);

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const toggleSave = useCallback(
    async (schemeId: string) => {
      const ids = await readSavedSchemeIds();
      const exists = ids.includes(schemeId);
      const next = exists ? ids.filter((id) => id !== schemeId) : [...ids, schemeId];
      await writeSavedSchemeIds(next);
      setSavedIds(next);
    },
    []
  );

  const rows = useMemo(() => {
    let list = GOV_SCHEMES;
    if (tab === "relevant") {
      list = list.filter((row) => isSchemeLikelyRelevant(row, user?.locationLabel));
    } else if (tab === "mine") {
      list = list.filter((row) => savedSet.has(row.id));
    }
    if (filter !== "all") list = list.filter((row) => row.category === filter);
    return searchGovSchemes(query, list);
  }, [filter, query, savedSet, tab, user?.locationLabel]);

  if (selected) {
    return <SchemeDetailView scheme={selected} onBack={() => setSelected(null)} />;
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <StatusBar barStyle="light-content" />

      <View style={styles.header}>
        <Pressable onPress={onBack} hitSlop={10} style={styles.roundBtn} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={20} color={APP_TEXT} />
        </Pressable>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t("schemesTitle")}
          </Text>
          <View style={styles.locationChip}>
            <Ionicons name="location-sharp" size={11} color={APP_LIME} />
            <Text style={styles.locationText} numberOfLines={1}>
              {user?.locationLabel?.trim() || "All India"}
            </Text>
          </View>
        </View>
        <View style={styles.savedCountBadge}>
          <Ionicons name="bookmark" size={14} color={APP_LIME} />
          <Text style={styles.savedCountText}>{savedIds.length}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <LinearGradient
          colors={["#132D1B", "#1B4327", "#121712"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <View style={styles.heroTopRow}>
            <View style={styles.heroBadge}>
              <Ionicons name="shield-checkmark" size={12} color={APP_TEXT_ON_LIME} />
              <Text style={styles.heroBadgeText}>OFFICIAL PORTALS</Text>
            </View>
            <Text style={styles.heroCountText}>{GOV_SCHEMES.length} Programs</Text>
          </View>
          <Text style={styles.heroTitle}>Government Support for Farmers</Text>
          <Text style={styles.heroSub}>{t("schemesDisclaimer")}</Text>
        </LinearGradient>

        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={APP_LIME} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t("schemesSearchPlaceholder")}
            placeholderTextColor={APP_TEXT_MUTED}
            style={styles.searchInput}
            returnKeyType="search"
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={APP_TEXT_MUTED} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.segmentWrap}>
          {(
            [
              ["relevant", t("schemesTabRelevant")],
              ["browse", t("schemesTabBrowse")],
              ["mine", `${t("schemesTabMine")} (${savedIds.length})`]
            ] as const
          ).map(([id, label]) => {
            const active = tab === id;
            return (
              <Pressable
                key={id}
                onPress={() => setTab(id)}
                style={[styles.segmentBtn, active ? styles.segmentBtnActive : null]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.segmentText, active ? styles.segmentTextActive : null]} numberOfLines={1}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.catScroll}
          contentContainerStyle={styles.catRow}
        >
          {GOV_SCHEME_CATEGORIES.map((cat) => {
            const active = filter === cat.id;
            return (
              <Pressable
                key={cat.id}
                onPress={() => setFilter(cat.id)}
                style={[styles.catChip, active ? styles.catChipActive : null]}
                accessibilityRole="button"
              >
                <Ionicons
                  name={CATEGORY_ICONS[cat.id] || "ribbon-outline"}
                  size={14}
                  color={active ? APP_TEXT_ON_LIME : APP_LIME}
                />
                <Text style={[styles.catChipText, active ? styles.catChipTextActive : null]}>
                  {cat.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {rows.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="ribbon-outline" size={30} color={APP_LIME} />
            <Text style={styles.emptyTitle}>
              {tab === "mine" && !query.trim() ? t("schemesSavedEmpty") : t("schemesEmpty")}
            </Text>
            {filter !== "all" || query.trim() ? (
              <Pressable
                style={styles.resetBtn}
                onPress={() => {
                  setFilter("all");
                  setQuery("");
                }}
              >
                <Text style={styles.resetBtnText}>Reset filters</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View style={styles.list}>
            {rows.map((scheme) => {
              const isSaved = savedSet.has(scheme.id);
              const relevant = isSchemeLikelyRelevant(scheme, user?.locationLabel);
              const catIcon = CATEGORY_ICONS[scheme.category] || "ribbon-outline";
              return (
                <Pressable key={scheme.id} style={styles.card} onPress={() => setSelected(scheme)}>
                  <View style={styles.cardTopRow}>
                    <View style={styles.cardCategoryWrap}>
                      <View style={styles.cardIconWell}>
                        <Ionicons name={catIcon} size={18} color={APP_LIME} />
                      </View>
                      <Text style={styles.cardCategory}>{scheme.categoryLabel}</Text>
                    </View>
                    <View style={styles.cardTopActions}>
                      {relevant ? (
                        <View style={styles.badge}>
                          <Ionicons name="sparkles" size={11} color={APP_TEXT_ON_LIME} />
                          <Text style={styles.badgeText}>{t("schemesLikelyRelevant")}</Text>
                        </View>
                      ) : null}
                      <Pressable
                        hitSlop={10}
                        onPress={() => void toggleSave(scheme.id)}
                        style={styles.bookmarkBtn}
                        accessibilityLabel={isSaved ? "Remove saved scheme" : "Save scheme"}
                      >
                        <Ionicons name={isSaved ? "bookmark" : "bookmark-outline"} size={18} color={APP_LIME} />
                      </Pressable>
                    </View>
                  </View>

                  <Text style={styles.cardName}>{scheme.name}</Text>
                  <Text style={styles.cardSummary} numberOfLines={3}>
                    {scheme.summary}
                  </Text>

                  <View style={styles.cardFooter}>
                    <View style={styles.deadlineChip}>
                      <Ionicons name="calendar-outline" size={13} color={APP_TEXT_MUTED} />
                      <Text style={styles.deadlineText} numberOfLines={1}>
                        {scheme.deadlineLabel}
                      </Text>
                    </View>
                    <View style={styles.viewPill}>
                      <Text style={styles.viewText}>{t("schemesViewDetails")}</Text>
                      <Ionicons name="arrow-forward" size={13} color={APP_TEXT_ON_LIME} />
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#121412" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  roundBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  headerTitleWrap: { flex: 1, minWidth: 0 },
  headerTitle: { color: APP_TEXT, fontSize: 19, fontWeight: "800" },
  locationChip: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  locationText: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600" },
  savedCountBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.25)",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 7
  },
  savedCountText: { color: APP_LIME, fontSize: 12, fontWeight: "800" },
  scrollBody: { paddingHorizontal: 14, paddingBottom: 38 },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.25)",
    padding: 16,
    marginBottom: 14
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10
  },
  heroBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3
  },
  heroBadgeText: { color: APP_TEXT_ON_LIME, fontSize: 10, fontWeight: "800", letterSpacing: 0.4 },
  heroCountText: { color: APP_LIME, fontSize: 12, fontWeight: "700" },
  heroTitle: { color: "#ffffff", fontSize: 21, fontWeight: "800", lineHeight: 26 },
  heroSub: { color: "#c9d9ce", fontSize: 12, lineHeight: 18, marginTop: 6 },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 14,
    paddingHorizontal: 14,
    marginBottom: 12
  },
  searchInput: {
    flex: 1,
    color: APP_TEXT,
    fontSize: 14,
    paddingVertical: 11,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as any) : null)
  },
  segmentWrap: {
    flexDirection: "row",
    backgroundColor: "#1B1F1B",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 4,
    gap: 4,
    marginBottom: 12
  },
  segmentBtn: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center"
  },
  segmentBtnActive: { backgroundColor: APP_LIME },
  segmentText: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "700" },
  segmentTextActive: { color: APP_TEXT_ON_LIME, fontWeight: "800" },
  catScroll: { flexGrow: 0, marginBottom: 14 },
  catRow: { gap: 8, paddingRight: 8 },
  catChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  catChipActive: { backgroundColor: APP_LIME, borderColor: APP_LIME },
  catChipText: { color: APP_TEXT, fontSize: 12, fontWeight: "700" },
  catChipTextActive: { color: APP_TEXT_ON_LIME, fontWeight: "800" },
  list: { gap: 12 },
  card: {
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 15
  },
  cardTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 10
  },
  cardCategoryWrap: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  cardIconWell: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.25)",
    alignItems: "center",
    justifyContent: "center"
  },
  cardCategory: { color: APP_LIME, fontSize: 12, fontWeight: "700", flexShrink: 1 },
  cardTopActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  badgeText: { color: APP_TEXT_ON_LIME, fontSize: 10, fontWeight: "800" },
  bookmarkBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#252925",
    alignItems: "center",
    justifyContent: "center"
  },
  cardName: { fontSize: 17, fontWeight: "800", color: APP_TEXT, lineHeight: 22 },
  cardSummary: { color: APP_TEXT_MUTED, fontSize: 13, lineHeight: 19, marginTop: 6 },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)"
  },
  deadlineChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 1
  },
  deadlineText: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600" },
  viewPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7
  },
  viewText: { color: APP_TEXT_ON_LIME, fontWeight: "800", fontSize: 12 },
  emptyCard: {
    alignItems: "center",
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 28,
    gap: 10,
    marginTop: 10
  },
  emptyTitle: { color: APP_TEXT_MUTED, fontSize: 14, textAlign: "center", lineHeight: 20 },
  resetBtn: {
    marginTop: 4,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9
  },
  resetBtnText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" }
});
