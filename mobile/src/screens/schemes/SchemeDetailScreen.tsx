import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Linking, Modal, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { getGovSchemeById, type GovScheme } from "../../data/govSchemes";
import { useLanguage } from "../../localization/LanguageContext";
import type { RootStackParamList } from "../../navigation/rootStackTypes";
import { useAndroidScreenBack } from "../../navigation/useAndroidScreenBack";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../theme/appColors";
import { readSavedSchemeIds, writeSavedSchemeIds } from "./schemeStore";

export function SchemeDetailView({
  scheme,
  onBack
}: {
  scheme: GovScheme;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const [saved, setSaved] = useState(false);
  const [eligibleOpen, setEligibleOpen] = useState(false);

  useEffect(() => {
    setEligibleOpen(false);
    void readSavedSchemeIds().then((ids) => setSaved(ids.includes(scheme.id)));
  }, [scheme.id]);

  const toggleSaved = useCallback(async () => {
    const ids = await readSavedSchemeIds();
    const next = saved ? ids.filter((id) => id !== scheme.id) : [...ids, scheme.id];
    await writeSavedSchemeIds(next);
    setSaved(!saved);
  }, [saved, scheme.id]);

  const openOfficialSite = useCallback(async () => {
    try {
      await Linking.openURL(scheme.officialUrl);
    } catch {
      Alert.alert(t("schemesOpenFailed"));
    }
  }, [scheme.officialUrl, t]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <StatusBar barStyle="light-content" />
      <View style={styles.head}>
        <Pressable onPress={onBack} style={styles.roundBtn} hitSlop={10} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={20} color={APP_TEXT} />
        </Pressable>
        <View style={styles.headPill}>
          <Ionicons name="shield-checkmark" size={13} color={APP_LIME} />
          <Text style={styles.headPillText} numberOfLines={1}>
            {scheme.categoryLabel}
          </Text>
        </View>
        <Pressable
          onPress={() => void toggleSaved()}
          style={styles.roundBtn}
          hitSlop={10}
          accessibilityLabel={t("schemesSave")}
        >
          <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={19} color={APP_LIME} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: 28 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        <LinearGradient
          colors={["#132D1B", "#1A3B24", "#121712"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <Text style={styles.kicker}>{scheme.categoryLabel.toUpperCase()}</Text>
          <Text style={styles.title}>{scheme.name}</Text>
          <Text style={styles.lead}>{scheme.description}</Text>
          <View style={styles.metaRow}>
            <View style={styles.metaChip}>
              <Ionicons name="calendar-outline" size={13} color={APP_LIME} />
              <Text style={styles.metaChipText}>Deadline: {scheme.deadlineLabel}</Text>
            </View>
            <View style={styles.metaChip}>
              <Ionicons name="checkmark-circle-outline" size={13} color={APP_LIME} />
              <Text style={styles.metaChipText}>Verified {scheme.verifiedLabel}</Text>
            </View>
          </View>
        </LinearGradient>

        <View style={styles.infoCard}>
          <View style={styles.infoHeader}>
            <View style={styles.infoIconWell}>
              <Ionicons name="people-outline" size={18} color={APP_LIME} />
            </View>
            <Text style={styles.infoTitle}>{t("schemesWhoFor")}</Text>
          </View>
          <Text style={styles.infoBody}>{scheme.whoFor}</Text>
        </View>

        <View style={styles.infoCard}>
          <View style={styles.infoHeader}>
            <View style={styles.infoIconWell}>
              <Ionicons name="document-text-outline" size={18} color={APP_LIME} />
            </View>
            <Text style={styles.infoTitle}>{t("schemesDocuments")}</Text>
          </View>
          <Text style={styles.infoBody}>{scheme.documents}</Text>
        </View>

        {scheme.note ? (
          <View style={styles.noteCard}>
            <Ionicons name="information-circle-outline" size={18} color="#fde047" />
            <Text style={styles.noteText}>{scheme.note}</Text>
          </View>
        ) : null}

        <View style={styles.actions}>
          <Pressable style={styles.primary} onPress={() => setEligibleOpen(true)} accessibilityRole="button">
            <Ionicons name="checkmark-done-circle-outline" size={18} color={APP_TEXT_ON_LIME} />
            <Text style={styles.primaryText}>{t("schemesCheckEligible")}</Text>
          </Pressable>
          <Pressable style={styles.secondary} onPress={() => void openOfficialSite()} accessibilityRole="button">
            <Ionicons name="open-outline" size={17} color={APP_TEXT} />
            <Text style={styles.secondaryText}>{t("schemesOfficialSite")}</Text>
          </Pressable>
        </View>
      </ScrollView>

      <Modal visible={eligibleOpen} transparent animationType="fade" onRequestClose={() => setEligibleOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setEligibleOpen(false)}>
          <Pressable style={[styles.modalCard, { paddingBottom: 22 + insets.bottom }]} onPress={() => undefined}>
            <View style={styles.modalHeader}>
              <View style={styles.infoIconWell}>
                <Ionicons name="shield-checkmark-outline" size={18} color={APP_LIME} />
              </View>
              <Text style={styles.modalTitle}>{t("schemesEligibilityTitle")}</Text>
            </View>
            <View style={styles.modalBox}>
              <Text style={styles.modalBoxLabel}>{t("schemesWhoFor")}</Text>
              <Text style={styles.modalBody}>{scheme.whoFor}</Text>
            </View>
            <View style={styles.modalBox}>
              <Text style={styles.modalBoxLabel}>{t("schemesDocuments")}</Text>
              <Text style={styles.modalBody}>{scheme.documents}</Text>
            </View>
            <Text style={styles.modalHint}>{t("schemesEligibilityHint")}</Text>
            <Pressable
              style={styles.primary}
              accessibilityRole="button"
              onPress={() => {
                setEligibleOpen(false);
                void openOfficialSite();
              }}
            >
              <Ionicons name="open-outline" size={17} color={APP_TEXT_ON_LIME} />
              <Text style={styles.primaryText}>{t("schemesOfficialSite")}</Text>
            </Pressable>
            <Pressable
              style={styles.secondary}
              accessibilityRole="button"
              onPress={() => setEligibleOpen(false)}
            >
              <Text style={styles.secondaryText}>{t("done")}</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

export function SchemeDetailScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<RootStackParamList, "SchemeDetail">>();
  const { t } = useLanguage();
  const scheme = getGovSchemeById(String(route.params?.schemeId || ""));

  useAndroidScreenBack(
    useCallback(() => {
      navigation.goBack();
      return true;
    }, [navigation])
  );

  if (!scheme) {
    return (
      <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
        <StatusBar barStyle="light-content" />
        <View style={styles.head}>
          <Pressable onPress={() => navigation.goBack()} style={styles.roundBtn} hitSlop={10}>
            <Ionicons name="chevron-back" size={20} color={APP_TEXT} />
          </Pressable>
        </View>
        <Text style={styles.empty}>{t("schemesEmpty")}</Text>
      </SafeAreaView>
    );
  }

  return <SchemeDetailView scheme={scheme} onBack={() => navigation.goBack()} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#121412" },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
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
  headPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.25)",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    maxWidth: "62%"
  },
  headPillText: { color: APP_TEXT, fontSize: 12, fontWeight: "700" },
  body: { paddingHorizontal: 14, paddingTop: 4, gap: 12 },
  empty: { color: APP_TEXT_MUTED, padding: 20, textAlign: "center" },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 18
  },
  kicker: { color: APP_LIME, fontSize: 11, fontWeight: "800", letterSpacing: 0.7 },
  title: { fontSize: 24, fontWeight: "800", color: APP_TEXT, marginTop: 6, lineHeight: 30 },
  lead: { color: "#cfe0d4", fontSize: 14, lineHeight: 21, marginTop: 10 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 },
  metaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  metaChipText: { color: "#e8f3eb", fontSize: 12, fontWeight: "700" },
  infoCard: {
    backgroundColor: "#1B1F1B",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 16
  },
  infoHeader: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 8 },
  infoIconWell: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    alignItems: "center",
    justifyContent: "center"
  },
  infoTitle: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  infoBody: { color: APP_TEXT_MUTED, fontSize: 14, lineHeight: 21 },
  noteCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: "rgba(250, 204, 21, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(250, 204, 21, 0.3)",
    borderRadius: 16,
    padding: 14
  },
  noteText: { flex: 1, color: "#fef08a", fontSize: 13, lineHeight: 19 },
  actions: { gap: 10, marginTop: 4 },
  primary: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18
  },
  primaryText: { color: APP_TEXT_ON_LIME, fontWeight: "800", fontSize: 15 },
  secondary: {
    flexDirection: "row",
    gap: 8,
    borderRadius: 999,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#1B1F1B"
  },
  secondaryText: { color: APP_TEXT, fontWeight: "700", fontSize: 15 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.62)",
    justifyContent: "flex-end"
  },
  modalCard: {
    backgroundColor: "#1B1F1B",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 18,
    paddingTop: 18,
    gap: 12
  },
  modalHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  modalTitle: { color: APP_TEXT, fontSize: 18, fontWeight: "800", flex: 1 },
  modalBox: {
    backgroundColor: "#141714",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 12,
    gap: 4
  },
  modalBoxLabel: { color: APP_LIME, fontSize: 12, fontWeight: "700" },
  modalBody: { color: APP_TEXT, fontSize: 14, lineHeight: 20 },
  modalHint: { color: APP_TEXT_MUTED, fontSize: 13, lineHeight: 18 }
});
