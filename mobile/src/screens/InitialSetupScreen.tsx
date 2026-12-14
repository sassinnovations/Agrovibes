import { Asset } from "expo-asset";
import React, { createElement } from "react";
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useLanguage, type AppLanguage } from "../localization/LanguageContext";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { APP_BLACK, APP_LIME } from "../theme/appColors";

const SLIDES = [
  // {
  //   titleKey: "onboardingBrandTitle",
  //   subtitleKey: "onboardingBrandSubtitle",
  //   descriptionKey: "",
  //   mode: "brand",
  //   inverted: false
  // },
  {
    titleKey: "onboardingSlide3Title",
    subtitleKey: "onboardingSlide3Subtitle",
    descriptionKey: "onboardingSlide3Tag",
    mode: "feature",
    imageKey: "media",
    inverted: false
  }
  // {
  //   titleKey: "onboardingSlide4Title",
  //   subtitleKey: "onboardingSlide4Subtitle",
  //   descriptionKey: "onboardingSlide4Tag",
  //   mode: "feature",
  //   imageKey: "marketplace",
  //   inverted: true
  // },
  // {
  //   titleKey: "onboardingSlide5Title",
  //   subtitleKey: "onboardingSlide5Subtitle",
  //   descriptionKey: "onboardingSlide5Tag",
  //   mode: "feature",
  //   imageKey: "community",
  //   inverted: false
  // },
  // {
  //   titleKey: "onboardingSlide6Title",
  //   subtitleKey: "onboardingSlide6Subtitle",
  //   descriptionKey: "onboardingSlide6Tag",
  //   mode: "feature",
  //   imageKey: "learn",
  //   inverted: true
  // },
  // {
  //   titleKey: "onboardingSlide7Title",
  //   subtitleKey: "onboardingSlide7Subtitle",
  //   descriptionKey: "onboardingSlide7Tag",
  //   mode: "feature",
  //   imageKey: "logistics",
  //   inverted: false
  // },
  // {
  //   titleKey: "onboardingAllDoneTitle",
  //   subtitleKey: "onboardingAllDoneSubtitle",
  //   descriptionKey: "onboardingAllDoneTag",
  //   mode: "cta",
  //   imageKey: "alldone",
  //   inverted: true
  // }
] as const;

/** Single onboarding screen shown on launch (media only). */
const MEDIA_SLIDE = SLIDES[0];

const CROPVIBE_INTRO_IMAGE = require("../../assets/onboarding/cropvibe_intro.png");

type OnboardingImageKey = "media" | "marketplace" | "community" | "learn" | "logistics" | "alldone";

/** Metro may return a URL string on web, or a numeric module id on native. */
type OnboardingArtModule = number | string | { uri?: string; default?: string };

/** Large bottom illustrations (farmer / market artwork). */
const ONBOARDING_ART: Record<OnboardingImageKey, OnboardingArtModule> = {
  media: require("../../assets/onboarding/media.svg"),
  marketplace: require("../../assets/onboarding/marketplace.svg"),
  community: require("../../assets/onboarding/community.svg"),
  learn: require("../../assets/onboarding/educators.svg"),
  logistics: require("../../assets/onboarding/logistics.svg"),
  alldone: require("../../assets/onboarding/alldone.svg")
};

/** Intrinsic SVG aspect ratios (width / height) so art can fill screen width. */
const ONBOARDING_ART_ASPECT: Record<OnboardingImageKey, number> = {
  media: 428 / 427,
  marketplace: 430 / 405,
  community: 397 / 385,
  learn: 430 / 437,
  logistics: 384 / 371,
  alldone: 429 / 429
};

/** Small top tag icons next to Media / Marketplace / etc. */
const ONBOARDING_TAG_ICONS: Record<OnboardingImageKey, number> = {
  media: require("../../assets/onboarding/media-icon.png"),
  marketplace: require("../../assets/onboarding/market-icon.png"),
  community: require("../../assets/onboarding/community-icon.png"),
  learn: require("../../assets/onboarding/educator-icon.png"),
  logistics: require("../../assets/onboarding/logistics-icon.png"),
  alldone: require("../../assets/onboarding/done-icon.png")
};

function artModuleToUri(module: OnboardingArtModule): string | null {
  if (typeof module === "string" && module.length > 0) return module;
  if (typeof module === "object" && module !== null) {
    if (typeof module.uri === "string" && module.uri.length > 0) return module.uri;
    if (typeof module.default === "string" && module.default.length > 0) return module.default;
  }
  if (Platform.OS !== "web" && typeof module === "number") {
    const resolved = Image.resolveAssetSource(module);
    return resolved?.uri ?? null;
  }
  return null;
}

function OnboardingIllustration({ imageKey }: { imageKey: OnboardingImageKey }) {
  const artSource = ONBOARDING_ART[imageKey];
  const [uri, setUri] = React.useState<string | null>(() => artModuleToUri(artSource));
  const [width, setWidth] = React.useState(0);

  React.useEffect(() => {
    const direct = artModuleToUri(artSource);
    if (direct) {
      setUri(direct);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const asset = Asset.fromModule(artSource as number | string);
        await asset.downloadAsync();
        const nextUri = asset.localUri ?? asset.uri;
        if (!cancelled && nextUri) setUri(nextUri);
      } catch {
        /* leave uri null — layout placeholder stays */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [artSource]);

  const onLayout = (e: { nativeEvent: { layout: { width: number } } }) => {
    const next = Math.round(e.nativeEvent.layout.width);
    if (next > 0) setWidth(next);
  };

  const aspect = ONBOARDING_ART_ASPECT[imageKey];
  // Cap height so wide/short desktop viewports don't clip the illustration under the CTA.
  const maxH = Platform.OS === "web" ? Math.max(180, Math.round((typeof window !== "undefined" ? window.innerHeight : 700) * 0.42)) : Number.POSITIVE_INFINITY;
  const naturalH = width > 0 ? Math.round(width / aspect) : 0;
  const drawH = naturalH > 0 ? Math.min(naturalH, maxH) : 0;
  const drawW = drawH > 0 && naturalH > 0 ? Math.round(drawH * aspect) : width;

  if (!uri || drawW <= 0) {
    return <View style={styles.featureArtSvgWrap} onLayout={onLayout} />;
  }

  if (Platform.OS === "web") {
    return (
      <View style={styles.featureArtSvgWrap} onLayout={onLayout}>
        {createElement("img", {
          src: uri,
          alt: "",
          style: {
            width: drawW,
            height: drawH,
            maxWidth: "100%",
            maxHeight: "100%",
            objectFit: "contain",
            display: "block",
            pointerEvents: "none"
          }
        })}
      </View>
    );
  }

  const { SvgUri } = require("react-native-svg") as typeof import("react-native-svg");
  return (
    <View style={styles.featureArtSvgWrap} onLayout={onLayout}>
      <SvgUri uri={uri} width={drawW} height={drawH} />
    </View>
  );
}

const COLORS = {
  dark: APP_BLACK,
  ink: APP_BLACK,
  lime: APP_LIME,
  limeSoft: APP_LIME,
  muted: "#d8ded4",
  mutedDark: "#3d3d3d"
};

function BrandSplashImage() {
  return (
    <View style={styles.brandGifWrap}>
      <Image source={CROPVIBE_INTRO_IMAGE} style={styles.brandGif} resizeMode="cover" />
    </View>
  );
}

/** Auto-advance between onboarding slides (lower ms = faster). */
// const AUTOPLAY_INTERVAL_MS = 3500;

/** Matches fixed footer: 2 buttons + language row + padding (prevents art clipped under buttons). */
const ONBOARDING_FOOTER_BASE_HEIGHT = 186;

// /** Auto-scroll loops feature slides only; index 0 is the brand intro (manual swipe to view). */
// const ONBOARDING_AUTOPLAY_START_INDEX = 1;
// const ONBOARDING_PROGRESS_STEP_COUNT = SLIDES.length - ONBOARDING_AUTOPLAY_START_INDEX;

const LANGUAGE_OPTIONS: { value: AppLanguage; label: string; nativeLabel: string; helper: string }[] = [
  { value: "English", label: "English", nativeLabel: "English", helper: "App language" },
  { value: "Hindi", label: "Hindi", nativeLabel: "हिन्दी", helper: "ऐप की भाषा" },
  { value: "Telugu", label: "Telugu", nativeLabel: "తెలుగు", helper: "యాప్ భాష" },
  { value: "Kannada", label: "Kannada", nativeLabel: "ಕನ್ನಡ", helper: "ಅಪ್ಲಿಕೇಶನ್ ಭಾಷೆ" },
  { value: "Malayalam", label: "Malayalam", nativeLabel: "മലയാളം", helper: "ആപ്പ് ഭാഷ" },
  { value: "Tamil", label: "Tamil", nativeLabel: "தமிழ்", helper: "செயலி மொழி" },
  { value: "Marathi", label: "Marathi", nativeLabel: "मराठी", helper: "अॅप भाषा" },
  { value: "Bengali", label: "Bengali", nativeLabel: "বাংলা", helper: "অ্যাপের ভাষা" }
];

export function InitialSetupScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { language, setLanguage, t } = useLanguage();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const footerReserveHeight = ONBOARDING_FOOTER_BASE_HEIGHT + insets.bottom;
  const languageSheetHeight = Math.min(Math.max(360, Math.round(height * 0.62)), Math.round(height * 0.82));
  const languageListMaxHeight = Math.max(180, languageSheetHeight - 150);
  const [isLanguageSheetOpen, setIsLanguageSheetOpen] = React.useState(false);
  const item = MEDIA_SLIDE;
  const selectedLanguage = LANGUAGE_OPTIONS.find((option) => option.value === language) ?? LANGUAGE_OPTIONS[0];

  const selectLanguage = React.useCallback(
    async (nextLanguage: AppLanguage) => {
      await setLanguage(nextLanguage);
      setIsLanguageSheetOpen(false);
    },
    [setLanguage]
  );

  return (
    <SafeAreaView style={styles.root} edges={["top"]}>
      <View style={styles.carouselShell} pointerEvents="box-none">
        <View style={[styles.page, { width, height }]}>
          <View style={styles.content}>
            <View style={styles.featureWrap}>
              <View style={styles.copyWrap}>
                <View style={styles.slideTagRow}>
                  <Image
                    source={ONBOARDING_TAG_ICONS[item.imageKey]}
                    style={styles.slideTagIcon}
                    resizeMode="contain"
                  />
                  <Text style={styles.slideTag}>{t(item.descriptionKey)}</Text>
                </View>
                <Text style={styles.copyText}>{t(item.titleKey)}</Text>
                {t(item.subtitleKey) ? <Text style={styles.copySubText}>{t(item.subtitleKey)}</Text> : null}
              </View>
              <View style={styles.featureArtWrap}>
                <OnboardingIllustration imageKey={item.imageKey} />
              </View>
            </View>
          </View>
          <View style={{ height: footerReserveHeight }} />
        </View>
      </View>
      <View
        style={[
          styles.stableFooter,
          { paddingBottom: Math.max(16, insets.bottom + 8) },
          styles.stableFooterDark
        ]}
      >
          <View style={styles.authActionsWrap}>
            <Pressable
              style={styles.getStartedBtn}
              onPress={() => navigation.navigate("AuthChoice", { initialMode: "register" })}
            >
              <Text style={styles.getStartedBtnText}>{t("getStarted")}</Text>
            </Pressable>
            <Pressable style={styles.signInBtn} onPress={() => navigation.navigate("AuthChoice", { initialMode: "login" })}>
              <Text style={styles.signInBtnText}>{t("signIn")}</Text>
            </Pressable>
          </View>
          <View style={styles.langRow}>
            <Pressable
              accessibilityRole="button"
              style={[styles.languageSelector, styles.languageSelectorOnDark]}
              onPress={() => setIsLanguageSheetOpen(true)}
            >
              <Text style={styles.languageGlobe}>◎</Text>
              <View style={styles.languageSelectorCopy}>
                <Text style={[styles.languageSelectorLabel, styles.languageSelectorLabelOnDark]}>
                  {t("selectLanguage")}
                </Text>
                <Text style={[styles.languageSelectorValue, styles.languageSelectorValueOnDark]}>
                  {selectedLanguage.label}
                </Text>
              </View>
              <Text style={[styles.languageChevron, styles.languageChevronOnDark]}>˅</Text>
            </Pressable>
          </View>
        </View>
      <Modal
        animationType="slide"
        transparent
        visible={isLanguageSheetOpen}
        onRequestClose={() => setIsLanguageSheetOpen(false)}
      >
        <Pressable style={styles.languageModalBackdrop} onPress={() => setIsLanguageSheetOpen(false)}>
          <Pressable style={[styles.languageSheet, { height: languageSheetHeight }]} onPress={(event) => event.stopPropagation()}>
            <View style={styles.languageSheetHandle} />
            <Text style={styles.languageSheetTitle}>{t("chooseLanguageTitle").replace(/\n/g, " ")}</Text>
            <Text style={styles.languageSheetSubtitle}>{t("chooseLanguageSub")}</Text>
            <ScrollView
              style={[styles.languageListScroll, { maxHeight: languageListMaxHeight }]}
              contentContainerStyle={styles.languageList}
              showsVerticalScrollIndicator={false}
            >
              {LANGUAGE_OPTIONS.map((option) => {
                const isActive = option.value === language;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isActive }}
                    style={[styles.languageOption, isActive ? styles.languageOptionActive : null]}
                    onPress={() => selectLanguage(option.value)}
                  >
                    <View style={styles.languageOptionCopy}>
                      <Text style={[styles.languageOptionLabel, isActive ? styles.languageOptionLabelActive : null]}>
                        {option.label}
                      </Text>
                      <Text style={[styles.languageOptionNative, isActive ? styles.languageOptionNativeActive : null]}>
                        {option.nativeLabel}
                      </Text>
                      <Text style={styles.languageOptionHelper}>{option.helper}</Text>
                    </View>
                    <View style={[styles.languageRadio, isActive ? styles.languageRadioActive : null]}>
                      {isActive ? <Text style={styles.languageRadioCheck}>✓</Text> : null}
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.dark },
  rootLime: { backgroundColor: COLORS.lime },
  carouselShell: { flex: 1, position: "relative" },
  carouselShellLime: { backgroundColor: COLORS.lime },
  list: { flex: 1 },
  page: { backgroundColor: COLORS.dark, paddingHorizontal: 0, paddingTop: 8, paddingBottom: 12, justifyContent: "space-between" },
  pageBrand: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 },
  pageInverted: { backgroundColor: COLORS.lime },
  topBarWrap: { height: 24, justifyContent: "center", alignItems: "center", paddingHorizontal: 12 },
  progressRow: { flexDirection: "row", alignItems: "center", gap: 5, width: "100%" },
  progressSegment: { flex: 1, height: 4, borderRadius: 2 },
  progressSegmentDoneDark: { backgroundColor: COLORS.lime, opacity: 0.95 },
  progressSegmentPendingDark: { backgroundColor: "rgba(201, 255, 53, 0.22)" },
  progressSegmentDoneInverted: { backgroundColor: COLORS.ink },
  progressSegmentPendingInverted: { backgroundColor: "rgba(21, 23, 17, 0.18)" },
  content: { flex: 1 },
  brandGifWrap: {
    flex: 1,
    width: "100%",
    backgroundColor: "#000",
    alignItems: "stretch",
    justifyContent: "center",
    overflow: "hidden"
  },
  brandGif: {
    ...StyleSheet.absoluteFillObject,
    width: "100%",
    height: "100%"
  },
  heroWrap: { flex: 1, justifyContent: "flex-start" },
  heroLogoArea: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, minHeight: 200 },
  logoImage: { width: "82%", height: 62 },
  heroPatternWrap: { width: "100%", height: "45%", justifyContent: "flex-end" },
  heroPatternImage: { width: "100%", height: "100%" },
  featureWrap: { flex: 1, paddingTop: 12 },
  featureWrapCta: { paddingTop: 8 },
  copyWrap: { paddingTop: 0, paddingHorizontal: 16, minHeight: 130 },
  copyWrapCta: { minHeight: 0, paddingTop: 0 },
  slideTag: { color: COLORS.lime, fontSize: 18, fontWeight: "600", letterSpacing: 0.1 },
  slideTagRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 10
  },
  slideTagIcon: {
    width: 22,
    height: 22
  },
  featureArtWrap: {
    flex: 1,
    marginTop: 12,
    width: "100%",
    paddingTop: 8,
    alignItems: "center",
    justifyContent: "flex-end",
    minHeight: 160,
    maxHeight: "48%",
    overflow: "hidden"
  },
  featureArtWrapCta: {
    marginTop: 20,
    paddingTop: 8,
    justifyContent: "center",
    minHeight: 180,
    maxHeight: "52%"
  },
  featureArtSvgWrap: {
    width: "100%",
    maxHeight: "100%",
    alignItems: "center",
    justifyContent: "flex-end"
  },
  slideTagInverted: { color: "#262626" },
  copyText: {
    color: COLORS.lime,
    fontWeight: "600",
    fontSize: 32,
    lineHeight: 40,
    letterSpacing: 0,
    textTransform: "capitalize"
  },
  copyTextInverted: { color: COLORS.ink },
  copyTextCta: { textTransform: "none", fontSize: 30, lineHeight: 38 },
  copySubText: { marginTop: 10, color: COLORS.lime, fontWeight: "400", lineHeight: 21, fontSize: 15, maxWidth: "100%" },
  copySubTextInverted: { color: COLORS.ink, opacity: 0.82 },
  pageFooterSpaceBrand: { height: 8 },
  stableFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 12,
    paddingBottom: 16,
    paddingTop: 10
  },
  stableFooterDark: { backgroundColor: APP_BLACK },
  stableFooterLime: { backgroundColor: COLORS.lime },
  authActionsWrap: { marginBottom: 14, gap: 9 },
  getStartedBtn: {
    height: 48,
    borderRadius: 10,
    backgroundColor: "#1b1f23",
    alignItems: "center",
    justifyContent: "center"
  },
  getStartedBtnOnLime: {
    backgroundColor: APP_BLACK
  },
  getStartedBtnText: { color: COLORS.lime, fontSize: 14, fontWeight: "700" },
  getStartedBtnTextOnLime: { color: COLORS.lime },
  signInBtn: {
    height: 48,
    borderRadius: 10,
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center"
  },
  signInBtnOnLime: {
    backgroundColor: APP_BLACK,
    borderWidth: 1,
    borderColor: APP_BLACK
  },
  signInBtnText: { color: "#1b1f23", fontSize: 14, fontWeight: "700" },
  signInBtnTextOnLime: { color: COLORS.lime },
  langRow: { marginTop: 10, alignItems: "center" },
  languageSelector: {
    minWidth: 214,
    maxWidth: "100%",
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  languageSelectorOnDark: {
    borderColor: "rgba(201, 255, 53, 0.65)",
    backgroundColor: "rgba(255, 255, 255, 0.08)"
  },
  languageSelectorOnLime: {
    borderColor: APP_BLACK,
    backgroundColor: "rgba(38, 38, 38, 0.06)"
  },
  languageGlobe: { color: COLORS.lime, fontSize: 17, fontWeight: "900" },
  languageSelectorCopy: { flex: 1, minWidth: 0 },
  languageSelectorLabel: { fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  languageSelectorLabelOnDark: { color: "rgba(242, 244, 239, 0.7)" },
  languageSelectorLabelOnLime: { color: "rgba(21, 23, 17, 0.65)" },
  languageSelectorValue: { marginTop: 1, fontSize: 13, fontWeight: "900" },
  languageSelectorValueOnDark: { color: "#F2F4EF" },
  languageSelectorValueOnLime: { color: APP_BLACK },
  languageChevron: { fontSize: 18, fontWeight: "900" },
  languageChevronOnDark: { color: COLORS.lime },
  languageChevronOnLime: { color: APP_BLACK },
  languageModalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.58)",
    justifyContent: "flex-end"
  },
  languageSheet: {
    backgroundColor: "#151711",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 26,
    maxHeight: "80%",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.2)"
  },
  languageSheetHandle: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 4,
    backgroundColor: "rgba(242, 244, 239, 0.22)",
    marginBottom: 18
  },
  languageSheetTitle: { color: COLORS.lime, fontSize: 22, lineHeight: 28, fontWeight: "900" },
  languageSheetSubtitle: {
    color: "rgba(242, 244, 239, 0.72)",
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "600",
    marginTop: 8
  },
  languageListScroll: { marginTop: 18 },
  languageList: { gap: 10, paddingBottom: 12 },
  languageOption: {
    borderWidth: 1,
    borderColor: "rgba(242, 244, 239, 0.12)",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  languageOptionActive: {
    borderColor: COLORS.lime,
    backgroundColor: "rgba(201, 255, 53, 0.12)"
  },
  languageOptionCopy: { flex: 1, minWidth: 0 },
  languageOptionLabel: { color: "#F2F4EF", fontSize: 15, fontWeight: "900" },
  languageOptionLabelActive: { color: COLORS.lime },
  languageOptionNative: { color: "rgba(242, 244, 239, 0.86)", marginTop: 3, fontSize: 13, fontWeight: "800" },
  languageOptionNativeActive: { color: "#F2F4EF" },
  languageOptionHelper: { color: "rgba(242, 244, 239, 0.48)", marginTop: 4, fontSize: 11, fontWeight: "700" },
  languageRadio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(242, 244, 239, 0.32)",
    alignItems: "center",
    justifyContent: "center"
  },
  languageRadioActive: {
    backgroundColor: COLORS.lime,
    borderColor: COLORS.lime
  },
  languageRadioCheck: { color: APP_BLACK, fontSize: 13, fontWeight: "900" }
});
