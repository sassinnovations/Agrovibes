import { Ionicons } from "@expo/vector-icons";
import { Asset } from "expo-asset";
import React, { Suspense, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Dimensions,
  FlatList,
  Image,
  InteractionManager,
  Keyboard,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TextStyle,
  View
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Audio, InterruptionModeAndroid, InterruptionModeIOS } from "expo-av";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as FileSystem from "expo-file-system";
import { uploadVideoThumbnailFromUri } from "../utils/safeVideoThumbnail";
import { captureRef } from "react-native-view-shot";
import { FeedImage } from "./FeedImage";
import { AppVideo } from "./AppVideo";
import { AppEmojiPicker } from "./AppEmojiPicker";
import { DraggableOverlay, OverlayTrashZone, type OverlayPoint } from "./DraggableOverlay";
import { StickerSizeBar, StorySticker as StoryStickerGlyph } from "./StoryTextOverlay";
import {
  createHomePost,
  createHomeStory,
  fetchSocialNetwork,
  scheduleLiveSession,
  startScheduledLiveSession,
  shouldUseImageUpload,
  updateHomePostLiveVideo,
  uploadImageFile,
  uploadPickedMedia,
  type HomePost,
  type StorySticker
} from "../services/api";
import { launchWebCameraAsyncWithFacing } from "../utils/webCameraPicker";
import { useAuth } from "../auth/AuthContext";
import { InAppCameraCapture, isInAppCameraSupported, type InAppCameraCaptureMode } from "./InAppCameraCapture";
import { WebCameraCapture } from "./WebCameraCapture";
import { StoryCameraPreview } from "./StoryCameraPreview";
import type { StoryCameraPreviewHandle } from "./storyCameraTypes";
import { formatReelCountdown, REEL_MAX_RECORD_SECONDS } from "./storyCameraTypes";
import { useCameraPinchZoom } from "../hooks/useCameraPinchZoom";
import {
  defaultGalleryAlbums,
  fetchGalleryAlbums,
  fetchGalleryAssetsPage,
  defaultPostGallerySelection,
  recentsAlbumId,
  type GalleryAlbum,
  type GalleryGridAsset
} from "../utils/galleryAlbums";
import { clearMediaLibraryPermissionCache, ensureMediaLibraryAccess } from "../utils/mediaLibraryPermission";
import { APP_LIME, APP_LIME_SOFT_BG } from "../theme/appColors";
import { useLanguage } from "../localization/LanguageContext";
import { UserAvatar } from "./UserAvatar";
import {
  evaluateFarmingPostPolicy,
  FARMING_TOPICS,
  type FarmingTopicId
} from "../social/farmingContentPolicy";

/** LiveKit/WebRTC — loaded only when hosting a live stream. */
import { lazyScreen } from "../utils/lazyScreen";

/** LiveKit/WebRTC — lazy on native; sync require on web (Metro HMR-safe). */
const LiveKitRoomView = lazyScreen(
  () => import("../screens/live/LiveKitRoomView").then((m) => ({ default: m.LiveKitRoomView })),
  () => require("../screens/live/LiveKitRoomView").LiveKitRoomView
);

const CAMERA_GRID_ID = "__camera__";

function formatGalleryDuration(seconds?: number) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (!total) return "";
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function GalleryVideoBadge({ duration }: { duration?: number }) {
  const label = formatGalleryDuration(duration);
  return (
    <View style={label ? styles.igPostVideoDurationBadge : styles.storyGalleryVideoBadge}>
      {label ? (
        <Text style={styles.igPostVideoDurationText}>{label}</Text>
      ) : (
        <Ionicons name="play" size={10} color="#fff" />
      )}
    </View>
  );
}

const GalleryThumbnail = React.memo(function GalleryThumbnail({ uri }: { uri: string }) {
  return (
    <FeedImage
      source={{ uri }}
      style={{ width: "100%", height: "100%" }}
      contentFit="cover"
      cachePolicy="memory-disk"
      recyclingKey={uri}
      transition={0}
    />
  );
});

type TaggedPerson = { id: number; name: string };

interface CreateModalProps {
  visible: boolean;
  onClose: () => void;
  /** Called after a post or reel is created successfully (not for stories). Includes API `post` for optimistic feed merge. */
  onVideoPosted?: (post?: HomePost) => void;
  initialType?: CreateType | null;
  initialLiveTopic?: string;
  scheduledLiveId?: number;
  autoStartLive?: boolean;
}

export type CreateType = "reel" | "post" | "story" | "live";
const createModes: { key: CreateType; label: string }[] = [
  { key: "post", label: "POST" },
  { key: "story", label: "STORY" },
  { key: "reel", label: "REEL" },
  { key: "live", label: "LIVE" }
];

type CreativeFilterId = "none" | "warm" | "cool" | "mono" | "vivid" | "sunset" | "noir";
type CreativeFontId = "classic" | "modern" | "strong" | "neon";
type CreativeTextColor = "white" | "black" | "yellow" | "pink" | "blue" | "green";
type CreativeAudioTrack = { id: string; title: string; artist: string; previewUrl: string };

const FILTER_OPTIONS: { id: CreativeFilterId; label: string }[] = [
  { id: "none", label: "Normal" },
  { id: "warm", label: "Warm" },
  { id: "cool", label: "Cool" },
  { id: "mono", label: "B&W" },
  { id: "vivid", label: "Vivid" },
  { id: "sunset", label: "Sunset" },
  { id: "noir", label: "Noir" }
];

const POST_LOCATION_SUGGESTIONS = ["Hyderabad High-Tech City", "Vijayawada", "Pattabhipuram"];

const CREATE_CAMERA_ASSETS = {
  audio: require("../../assets/audio.svg"),
  effects: require("../../assets/effects.svg"),
  length: require("../../assets/length.svg"),
  teleprompter: require("../../assets/teleprometer.svg"),
  touchup: require("../../assets/touchup.svg"),
  torch: require("../../assets/torch.svg"),
  timer: require("../../assets/timer.svg"),
  settings: require("../../assets/settings-icon.svg")
} as const;

const STORY_PREVIEW_ASSETS = {
  letters: require("../../assets/letters-icon.svg"),
  sticker: require("../../assets/sticker.svg"),
  audio: require("../../assets/audio.svg"),
  effects: require("../../assets/effects.svg")
} as const;

type SvgIconModule = number | string | { uri?: string; default?: string };

function svgModuleToUri(module: SvgIconModule): string | null {
  if (typeof module === "string" && module.length > 0) return module;
  if (typeof module === "object" && module !== null) {
    if (typeof module.uri === "string" && module.uri.length > 0) return module.uri;
    if (typeof module.default === "string" && module.default.length > 0) return module.default;
  }
  if (typeof module === "number") {
    const resolver = (Image as unknown as { resolveAssetSource?: (asset: number) => { uri?: string } | undefined })
      .resolveAssetSource;
    if (typeof resolver !== "function") return null;
    const resolved = resolver(module);
    return resolved?.uri ?? null;
  }
  return null;
}

function CreateCameraSvgIcon({
  module,
  size = 20,
  fallbackName = "ellipse-outline"
}: {
  module: SvgIconModule;
  size?: number;
  fallbackName?: keyof typeof Ionicons.glyphMap;
}) {
  const [uri, setUri] = React.useState<string | null>(() => svgModuleToUri(module));
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    const direct = svgModuleToUri(module);
    setUri(direct);
    setFailed(false);
    if (direct) return;

    let cancelled = false;
    void (async () => {
      try {
        const asset = Asset.fromModule(module as number | string);
        await asset.downloadAsync();
        const nextUri = asset.localUri ?? asset.uri;
        if (!cancelled && nextUri) setUri(nextUri);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [module]);

  if (!uri || failed) {
    return <Ionicons name={fallbackName} size={size} color="#C9FF35" />;
  }

  if (Platform.OS === "web") {
    return React.createElement("img", {
      src: uri,
      alt: "",
      style: { width: size, height: size, display: "block", objectFit: "contain" },
      onError: () => setFailed(true)
    });
  }

  try {
    const { SvgUri } = require("react-native-svg") as typeof import("react-native-svg");
    return <SvgUri uri={uri} width={size} height={size} onError={() => setFailed(true)} />;
  } catch {
    return <Ionicons name={fallbackName} size={size} color="#C9FF35" />;
  }
}
const AUDIO_TRACKS: CreativeAudioTrack[] = [
  {
    id: "sunrise",
    title: "Sunrise Fields",
    artist: "Cropvibe",
    previewUrl: "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3"
  },
  {
    id: "tractor-beat",
    title: "Tractor Beat",
    artist: "Cropvibe",
    previewUrl: "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3"
  },
  {
    id: "rainfall",
    title: "Rainfall Mood",
    artist: "Cropvibe",
    previewUrl: "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3"
  }
];

function formatLiveElapsed(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateLabel(date: Date) {
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function timeLabel(value: string) {
  const [h, m] = value.split(":").map((part) => Number(part));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return value;
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const TEXT_COLOR_OPTIONS: { id: CreativeTextColor; hex: string }[] = [
  { id: "white", hex: "#FFFFFF" },
  { id: "black", hex: "#111111" },
  { id: "yellow", hex: "#FFE066" },
  { id: "pink", hex: "#FF66C4" },
  { id: "blue", hex: "#66D2FF" },
  { id: "green", hex: "#86EFAC" }
];

function creativeTextColorHex(id: CreativeTextColor) {
  return TEXT_COLOR_OPTIONS.find((c) => c.id === id)?.hex ?? "#FFFFFF";
}

function filterTint(id: CreativeFilterId): string | null {
  switch (id) {
    case "warm":
      return "rgba(255, 190, 100, 0.25)";
    case "cool":
      return "rgba(100, 180, 255, 0.22)";
    case "mono":
      return "rgba(80, 80, 80, 0.35)";
    case "vivid":
      return "rgba(255, 60, 160, 0.15)";
    case "sunset":
      return "rgba(255, 120, 60, 0.28)";
    case "noir":
      return "rgba(0, 0, 0, 0.38)";
    default:
      return null;
  }
}

/** Slot pitch for filter snap (centers land under shutter). */
const FILTER_CAROUSEL_SLOT = 64;
const FILTER_NEIGHBOR_SIZE = 40;
const FILTER_SHUTTER_OUTER = 80;
/** Fills the ring hole (outer 80 − border 5×2). */
const FILTER_SHUTTER_INNER = 70;
const ENTRY_TIMER_OPTIONS = [0, 3, 5, 7, 9, 11] as const;

/** Solid-ish swatch for filter circles / shutter (not the live camera overlay). */
function filterSwatchColor(id: CreativeFilterId): string {
  switch (id) {
    case "warm":
      return "rgba(255, 170, 70, 0.85)";
    case "cool":
      return "rgba(70, 150, 255, 0.8)";
    case "mono":
      return "rgba(120, 120, 120, 0.9)";
    case "vivid":
      return "rgba(255, 70, 170, 0.75)";
    case "sunset":
      return "rgba(255, 110, 50, 0.85)";
    case "noir":
      return "rgba(30, 30, 30, 0.95)";
    default:
      return "#303030";
  }
}

function creativeFontStyle(font: CreativeFontId, textColor: CreativeTextColor, withBackground: boolean): TextStyle {
  const color = creativeTextColorHex(textColor);
  const bg = withBackground
    ? textColor === "black"
      ? "rgba(255,255,255,0.9)"
      : "rgba(0,0,0,0.7)"
    : "transparent";

  switch (font) {
    case "modern":
      return {
        fontSize: 22,
        fontWeight: "700",
        color,
        backgroundColor: bg,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 8,
        overflow: "hidden",
        alignSelf: "center",
        letterSpacing: 0.4
      };
    case "strong":
      return {
        fontSize: 32,
        fontWeight: "900",
        color,
        textShadowColor: "#000",
        textShadowOffset: { width: 1, height: 2 },
        textShadowRadius: 4,
        backgroundColor: bg,
        paddingVertical: withBackground ? 6 : 0,
        paddingHorizontal: withBackground ? 12 : 0,
        borderRadius: 8,
        overflow: "hidden"
      };
    case "neon":
      return {
        fontSize: 26,
        fontWeight: "800",
        color,
        textShadowColor: textColor === "black" ? "#ffffff" : "#0a5c45",
        textShadowOffset: { width: 0, height: 0 },
        textShadowRadius: 8,
        backgroundColor: bg,
        paddingVertical: withBackground ? 6 : 0,
        paddingHorizontal: withBackground ? 12 : 0,
        borderRadius: 8,
        overflow: "hidden"
      };
    default:
      return {
        fontSize: 28,
        fontWeight: "700",
        color,
        textShadowColor: withBackground ? "transparent" : "rgba(0,0,0,0.85)",
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 6,
        backgroundColor: bg,
        paddingVertical: withBackground ? 6 : 0,
        paddingHorizontal: withBackground ? 12 : 0,
        borderRadius: 8,
        overflow: "hidden"
      };
  }
}

type MediaCreativeProps = {
  uri: string;
  isVideo: boolean;
  filter: CreativeFilterId;
  overlayText: string;
  font: CreativeFontId;
  textColor: CreativeTextColor;
  textBackground: boolean;
  musicLabel?: string;
  shouldPlay?: boolean;
  /** When set, text / stickers / music tag are draggable (story editor). */
  drag?: CreativeDragProps;
  /** Emoji stickers on a post or reel preview, without moving the caption text. */
  stickerLayer?: CreativeStickerLayer;
};

type CreativeStickerLayer = {
  stickers: StorySticker[];
  onStickerMove: (id: string, p: OverlayPoint) => void;
  onStickerRemove: (id: string) => void;
  onStickerPress: (id: string) => void;
};

type CreativeDragProps = CreativeStickerLayer & {
  textPoint: OverlayPoint;
  onTextMove: (p: OverlayPoint) => void;
  onTextPress: () => void;
  onTextRemove: () => void;
  musicPoint: OverlayPoint;
  onMusicMove: (p: OverlayPoint) => void;
};

function PostComposeThumbnail({ uri, isVideo }: { uri: string; isVideo?: boolean }) {
  const [failed, setFailed] = React.useState(false);
  return (
    <View style={styles.igPostComposeThumb}>
      {uri && !failed ? (
        isVideo ? (
          <AppVideo style={styles.igPostComposeThumbImage} source={uri} shouldPlay={false} isMuted contentFit="cover" />
        ) : (
          <Image
            source={{ uri }}
            style={styles.igPostComposeThumbImage}
            resizeMode="cover"
            onError={() => setFailed(true)}
          />
        )
      ) : (
        <View style={styles.igPostComposeThumbFallback}>
          <Ionicons name={isVideo ? "play-circle-outline" : "image-outline"} size={30} color="rgba(255,255,255,0.35)" />
        </View>
      )}
      {isVideo ? (
        <View style={styles.igPostComposeThumbPlay} pointerEvents="none">
          <Ionicons name="play" size={14} color="#fff" />
        </View>
      ) : null}
    </View>
  );
}

const MediaWithCreative = React.forwardRef<View, MediaCreativeProps>(function MediaWithCreative(
  { uri, isVideo, filter, overlayText, font, textColor, textBackground, musicLabel, shouldPlay = true, drag, stickerLayer },
  ref
) {
  const tint = filterTint(filter);
  const [frame, setFrame] = React.useState({ width: 0, height: 0 });
  const [dragState, setDragState] = React.useState({ active: false, overTrash: false });
  const onDragActiveChange = React.useCallback(
    (active: boolean, overTrash: boolean) =>
      setDragState((prev) => (prev.active === active && prev.overTrash === overTrash ? prev : { active, overTrash })),
    []
  );
  const media = (
    <View style={StyleSheet.absoluteFillObject}>
      {isVideo ? (
        <AppVideo
          style={{ width: "100%", height: "100%" }}
          source={uri}
          shouldPlay={shouldPlay}
          isLooping
          contentFit="contain"
        />
      ) : (
        <Image style={{ width: "100%", height: "100%" }} source={{ uri }} resizeMode="contain" />
      )}
    </View>
  );

  if (drag) {
    const text = overlayText.trim();
    return (
      <View
        ref={ref}
        collapsable={false}
        style={{ flex: 1, width: "100%" }}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setFrame((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
        }}
      >
        {media}
        {tint ? <View pointerEvents="none" style={[StyleSheet.absoluteFillObject, { backgroundColor: tint }]} /> : null}
        {frame.width > 0 ? (
          <>
            {text ? (
              <DraggableOverlay
                position={drag.textPoint}
                containerWidth={frame.width}
                containerHeight={frame.height}
                onMove={drag.onTextMove}
                onPress={drag.onTextPress}
                onRemove={drag.onTextRemove}
                onDragActiveChange={onDragActiveChange}
              >
                <Text style={[{ textAlign: "center" }, creativeFontStyle(font, textColor, textBackground)]}>{text}</Text>
              </DraggableOverlay>
            ) : null}
            {drag.stickers.map((s) => (
              <DraggableOverlay
                key={s.id}
                position={{ x: s.x, y: s.y }}
                containerWidth={frame.width}
                containerHeight={frame.height}
                onMove={(p) => drag.onStickerMove(s.id, p)}
                onPress={() => drag.onStickerPress(s.id)}
                onRemove={() => drag.onStickerRemove(s.id)}
                onDragActiveChange={onDragActiveChange}
              >
                <StoryStickerGlyph emoji={s.emoji} scale={s.scale} />
              </DraggableOverlay>
            ))}
            {musicLabel ? (
              <DraggableOverlay
                position={drag.musicPoint}
                containerWidth={frame.width}
                containerHeight={frame.height}
                onMove={drag.onMusicMove}
                onDragActiveChange={onDragActiveChange}
              >
                <View style={styles.creativeMusicPill}>
                  <Text style={styles.creativeMusicPillText} numberOfLines={1}>♪ {musicLabel}</Text>
                </View>
              </DraggableOverlay>
            ) : null}
            <OverlayTrashZone visible={dragState.active} active={dragState.overTrash} />
          </>
        ) : null}
      </View>
    );
  }

  const looseStickers = stickerLayer?.stickers ?? [];
  return (
    <View
      ref={ref}
      collapsable={false}
      style={{ flex: 1, width: "100%" }}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setFrame((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
      }}
    >
      {media}
      {tint ? <View pointerEvents="none" style={[StyleSheet.absoluteFillObject, { backgroundColor: tint }]} /> : null}
      {frame.width > 0 && stickerLayer
        ? looseStickers.map((s) => (
            <DraggableOverlay
              key={s.id}
              position={{ x: s.x, y: s.y }}
              containerWidth={frame.width}
              containerHeight={frame.height}
              onMove={(p) => stickerLayer.onStickerMove(s.id, p)}
              onPress={() => stickerLayer.onStickerPress(s.id)}
              onRemove={() => stickerLayer.onStickerRemove(s.id)}
              onDragActiveChange={onDragActiveChange}
            >
              <StoryStickerGlyph emoji={s.emoji} scale={s.scale} />
            </DraggableOverlay>
          ))
        : null}
      {frame.width > 0 && stickerLayer ? <OverlayTrashZone visible={dragState.active} active={dragState.overTrash} /> : null}
      {overlayText.trim().length > 0 ? (
        <Text
          style={[
            {
              position: "absolute",
              left: 12,
              right: 12,
              bottom: "16%",
              textAlign: "center"
            },
            creativeFontStyle(font, textColor, textBackground)
          ]}
        >
          {overlayText}
        </Text>
      ) : null}
      {musicLabel ? (
        <View
          style={{
            position: "absolute",
            left: 12,
            right: 12,
            bottom: 14,
            borderRadius: 14,
            paddingHorizontal: 10,
            paddingVertical: 6,
            backgroundColor: "rgba(0,0,0,0.5)",
            alignSelf: "center"
          }}
        >
          <Text style={{ color: "#fff", fontSize: 12, fontWeight: "700", textAlign: "center" }}>♪ {musicLabel}</Text>
        </View>
      ) : null}
    </View>
  );
});

export function CreateModal({
  visible,
  onClose,
  onVideoPosted,
  initialType = null,
  initialLiveTopic,
  scheduledLiveId,
  autoStartLive = false
}: CreateModalProps) {
  const { t } = useLanguage();
  const createModes = React.useMemo(
    () =>
      [
        { key: "post" as const, label: t("createModePost") },
        { key: "story" as const, label: t("createModeStory") },
        { key: "reel" as const, label: t("createModeReel") },
        { key: "live" as const, label: t("createModeLive") }
      ],
    [t]
  );
  const filterOptions = React.useMemo(
    () =>
      [
        { id: "none" as const, label: t("filterNormal") },
        { id: "warm" as const, label: t("filterWarm") },
        { id: "cool" as const, label: t("filterCool") },
        { id: "mono" as const, label: t("filterBw") },
        { id: "vivid" as const, label: t("filterVivid") },
        { id: "sunset" as const, label: t("filterSunset") },
        { id: "noir" as const, label: t("filterNoir") }
      ],
    [t]
  );
  const insets = useSafeAreaInsets();
  /**
   * Android RN Modals already sit between the status bar and the nav bar.
   * Re-applying the app-window safe-area insets (or a StatusBar floor) adds a
   * second gap that stays the same on short and tall phones. iOS fullscreen
   * modals are edge-to-edge, so they still need the notch / home-indicator.
   */
  const cameraTopPad = Platform.OS === "ios" ? insets.top : 6;
  const cameraBottomPad = Platform.OS === "ios" ? insets.bottom : 0;
  const [liveCameraLayoutKey, setLiveCameraLayoutKey] = useState(0);
  const bumpLiveCameraLayout = React.useCallback(() => {
    setLiveCameraLayoutKey((n) => n + 1);
  }, []);

  React.useEffect(() => {
    if (Platform.OS !== "android") return;
    const onHide = () => {
      InteractionManager.runAfterInteractions(() => bumpLiveCameraLayout());
    };
    const sub = Keyboard.addListener("keyboardDidHide", onHide);
    return () => sub.remove();
  }, [bumpLiveCameraLayout]);
  const { user, token } = useAuth();
  const [createType, setCreateType] = useState<CreateType | null>(null);
  const [entryCameraFacing, setEntryCameraFacing] = useState(ImagePicker.CameraType.back);
  const [fullScreenCameraOpen, setFullScreenCameraOpen] = useState(false);
  const [entryFlashOn, setEntryFlashOn] = useState(false);
  const [entryZoomLabel, setEntryZoomLabel] = useState<"1x" | "2x">("1x");
  /** Instagram-style shutter delay: 0 = off, else countdown seconds. */
  const [entryTimerSec, setEntryTimerSec] = useState<0 | 3 | 5 | 7 | 9 | 11>(0);
  const [entryCountdown, setEntryCountdown] = useState<number | null>(null);
  const entryCountdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [entryStoryTool, setEntryStoryTool] = useState<"none" | "create" | "boomerang" | "layout" | "handsfree">("none");
  const [entryLeftRailExpanded, setEntryLeftRailExpanded] = useState(false);
  const [createStep, setCreateStep] = useState<"preview" | "compose">("preview");
  const [entryType, setEntryType] = useState<CreateType>("story");
  const [caption, setCaption] = useState("");
  const [farmingTopicId, setFarmingTopicId] = useState<FarmingTopicId | null>(null);
  const [farmingConfirmed, setFarmingConfirmed] = useState(false);
  const [videoUrl, setVideoUrl] = useState("");
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [liveMode, setLiveMode] = useState<"now" | "schedule" | null>(null);
  const [liveScheduleTopic, setLiveScheduleTopic] = useState("");
  const [liveScheduleDate, setLiveScheduleDate] = useState("");
  const [liveScheduleTime, setLiveScheduleTime] = useState("");
  const [showLiveDatePicker, setShowLiveDatePicker] = useState(false);
  const [showLiveTimePicker, setShowLiveTimePicker] = useState(false);
  const [showLiveSetupSheet, setShowLiveSetupSheet] = useState(false);
  const [showLiveTitleSheet, setShowLiveTitleSheet] = useState(false);
  const [liveTitleDraft, setLiveTitleDraft] = useState("");
  const [pickedStoryVideoUri, setPickedStoryVideoUri] = useState<string>("");
  const [pickedStoryAsset, setPickedStoryAsset] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [pickedStoryMediaType, setPickedStoryMediaType] = useState<"image" | "video" | null>(null);
  /** Post / reel picks (reel always length 1). */
  const [pickedPostAssets, setPickedPostAssets] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [creativeFilter, setCreativeFilter] = useState<CreativeFilterId>("none");
  const creativeFilterRef = useRef<CreativeFilterId>("none");
  creativeFilterRef.current = creativeFilter;
  const filterListRef = useRef<FlatList<(typeof filterOptions)[number]>>(null);
  const filterScrollSyncingRef = useRef(false);
  const filterOffsetRef = useRef(0);
  const filterSnapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [filterCarouselWidth, setFilterCarouselWidth] = useState(0);
  const selectedFilterIndex = Math.max(
    0,
    filterOptions.findIndex((f) => f.id === creativeFilter)
  );
  const filterCarouselSidePad = Math.max(0, (filterCarouselWidth - FILTER_CAROUSEL_SLOT) / 2);

  const clearFilterSnapTimer = React.useCallback(() => {
    if (filterSnapTimerRef.current) {
      clearTimeout(filterSnapTimerRef.current);
      filterSnapTimerRef.current = null;
    }
  }, []);

  const indexFromFilterOffset = React.useCallback(
    (offsetX: number) => {
      const index = Math.round(offsetX / FILTER_CAROUSEL_SLOT);
      return Math.max(0, Math.min(filterOptions.length - 1, index));
    },
    [filterOptions.length]
  );

  const commitFilterAtIndex = React.useCallback(
    (index: number) => {
      const next = filterOptions[index]?.id;
      if (next && next !== creativeFilterRef.current) setCreativeFilter(next);
    },
    [filterOptions]
  );

  const scrollFilterCarouselToIndex = React.useCallback(
    (index: number, animated = true) => {
      const clamped = Math.max(0, Math.min(filterOptions.length - 1, index));
      const targetX = clamped * FILTER_CAROUSEL_SLOT;
      clearFilterSnapTimer();
      filterScrollSyncingRef.current = true;
      filterOffsetRef.current = targetX;
      commitFilterAtIndex(clamped);
      filterListRef.current?.scrollToOffset({ offset: targetX, animated });
      filterSnapTimerRef.current = setTimeout(
        () => {
          filterListRef.current?.scrollToOffset({ offset: targetX, animated: false });
          filterOffsetRef.current = targetX;
          filterScrollSyncingRef.current = false;
          filterSnapTimerRef.current = null;
        },
        animated ? 280 : 0
      );
    },
    [clearFilterSnapTimer, commitFilterAtIndex, filterOptions.length]
  );

  const snapFilterCarouselToNearest = React.useCallback(
    (offsetX: number, animated = true) => {
      scrollFilterCarouselToIndex(indexFromFilterOffset(offsetX), animated);
    },
    [indexFromFilterOffset, scrollFilterCarouselToIndex]
  );

  React.useEffect(() => {
    if (!visible || filterCarouselWidth <= 0) return;
    const index = Math.max(0, filterOptions.findIndex((f) => f.id === creativeFilterRef.current));
    scrollFilterCarouselToIndex(index, false);
  }, [visible, filterCarouselWidth, scrollFilterCarouselToIndex, filterOptions]);

  React.useEffect(() => () => clearFilterSnapTimer(), [clearFilterSnapTimer]);
  const [creativeText, setCreativeText] = useState("");
  const [creativeFont, setCreativeFont] = useState<CreativeFontId>("classic");
  const [creativeTextColor, setCreativeTextColor] = useState<CreativeTextColor>("white");
  const [creativeTextBackground, setCreativeTextBackground] = useState(false);
  const [storyTextPoint, setStoryTextPoint] = useState<OverlayPoint>({ x: 0.5, y: 0.5 });
  const [storyMusicPoint, setStoryMusicPoint] = useState<OverlayPoint>({ x: 0.5, y: 0.9 });
  const [storyStickers, setStoryStickers] = useState<StorySticker[]>([]);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);
  const [showCreativeTextPanel, setShowCreativeTextPanel] = useState(false);
  const [showCreativeFilterPanel, setShowCreativeFilterPanel] = useState(false);
  const [showStickerPanel, setShowStickerPanel] = useState(false);
  const [showEditPanel, setShowEditPanel] = useState(false);
  const [showAudioPanel, setShowAudioPanel] = useState(false);
  const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<string | null>(null);
  const [audioPreviewTrackId, setAudioPreviewTrackId] = useState<string | null>(null);
  const [audioQuery, setAudioQuery] = useState("");
  const [audioSearchResults, setAudioSearchResults] = useState<CreativeAudioTrack[]>([]);
  const [audioSearchLoading, setAudioSearchLoading] = useState(false);
  const [audioSearchError, setAudioSearchError] = useState("");
  const [recentGridAssets, setRecentGridAssets] = useState<GalleryGridAsset[]>([]);
  const [galleryAlbums, setGalleryAlbums] = useState<GalleryAlbum[]>(defaultGalleryAlbums());
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryLoadingMore, setGalleryLoadingMore] = useState(false);
  const [galleryHasMore, setGalleryHasMore] = useState(false);
  const galleryEndCursorRef = useRef<string | null>(null);
  const galleryRefreshIdRef = useRef(0);
  const postGalleryListRef = useRef<FlatList>(null);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [showAlbumPicker, setShowAlbumPicker] = useState(false);
  const [captureEntryView, setCaptureEntryView] = useState<"camera" | "gallery">("camera");
  const entryCameraRef = useRef<StoryCameraPreviewHandle>(null);
  const entryShutterLongPressRef = useRef(false);
  const entryAutoRecordDoneRef = useRef(false);
  const liveDraftPostIdRef = useRef<number | null>(null);
  const liveServerPostIdRef = useRef<number | null>(null);
  const [entryIsRecording, setEntryIsRecording] = useState(false);
  const [entryRecordSecondsLeft, setEntryRecordSecondsLeft] = useState(REEL_MAX_RECORD_SECONDS);
  const [liveElapsedSeconds, setLiveElapsedSeconds] = useState(0);
  const [liveKitHostRoomName, setLiveKitHostRoomName] = useState("");
  const [liveKitHostTitle, setLiveKitHostTitle] = useState("");
  const [liveKitHostPostId, setLiveKitHostPostId] = useState<number | null>(null);
  const [liveKitHostSharePost, setLiveKitHostSharePost] = useState<HomePost | null>(null);
  const [liveKitHostOpen, setLiveKitHostOpen] = useState(false);
  const [liveHostCameraFacing, setLiveHostCameraFacing] = useState<"front" | "back">("front");
  const [entrySelectedIds, setEntrySelectedIds] = useState<string[]>([]);
  /** Instagram-style: post flow allows multiple photos and videos (up to 10). */
  const [entryMultiSelect, setEntryMultiSelect] = useState(true);
  const [postPreviewResizeMode, setPostPreviewResizeMode] = useState<"cover" | "contain">("cover");
  const [postLocation, setPostLocation] = useState("");
  const [showLocationPanel, setShowLocationPanel] = useState(false);
  const [locationDraft, setLocationDraft] = useState("");
  const [taggedPeople, setTaggedPeople] = useState<TaggedPerson[]>([]);
  const [showTagPeoplePanel, setShowTagPeoplePanel] = useState(false);
  const [followableUsers, setFollowableUsers] = useState<TaggedPerson[]>([]);
  const [followableLoading, setFollowableLoading] = useState(false);
  const [tagSearchQuery, setTagSearchQuery] = useState("");
  /** Snapshot of preview with text+filter for single-image post/reel (captured when leaving preview). */
  const [composedImageUri, setComposedImageUri] = useState<string | null>(null);
  const previewCaptureRef = useRef<View>(null);
  const audioPreviewRef = useRef<Audio.Sound | null>(null);
  const [errorText, setErrorText] = useState("");
  const [isSubmitting, setSubmitting] = useState(false);

  const liveDateOptions = React.useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Array.from({ length: 30 }, (_, index) => {
      const d = new Date(today);
      d.setDate(today.getDate() + index);
      return { value: dateKey(d), label: index === 0 ? "Today" : index === 1 ? "Tomorrow" : dateLabel(d) };
    });
  }, []);

  const liveTimeOptions = React.useMemo(
    () =>
      Array.from({ length: 48 }, (_, index) => {
        const hours = Math.floor(index / 2);
        const mins = index % 2 === 0 ? 0 : 30;
        const value = `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
        return { value, label: timeLabel(value) };
      }),
    []
  );

  const openCreativePanel = React.useCallback((panel: "text" | "filter" | "overlay") => {
    setShowEditPanel(false);
    setShowCreativeTextPanel(false);
    setShowCreativeFilterPanel(false);
    setShowStickerPanel(false);
    setTimeout(() => {
      if (panel === "text") setShowCreativeTextPanel(true);
      if (panel === "filter") setShowCreativeFilterPanel(true);
      if (panel === "overlay") setShowStickerPanel(true);
    }, 0);
  }, []);

  async function validateVideoSize(uri: string, maxMb: number) {
    if (Platform.OS === "web") return;
    const info = await FileSystem.getInfoAsync(uri, { size: true });
    const bytes = (info as { size?: number }).size ?? 0;
    if (!bytes) return;
    const mb = bytes / (1024 * 1024);
    if (mb > maxMb) {
      throw new Error(`Video is ${mb.toFixed(1)}MB. Please select a video under ${maxMb}MB.`);
    }
  }

  /** Bumped on every start/stop so a preview that finishes loading after Remove/Done never plays. */
  const audioPreviewRequestRef = useRef(0);

  const stopAudioPreview = React.useCallback(async () => {
    audioPreviewRequestRef.current += 1;
    setAudioPreviewTrackId(null);
    const sound = audioPreviewRef.current;
    audioPreviewRef.current = null;
    if (!sound) return;
    try {
      await sound.stopAsync();
    } catch {
      // ignore preview cleanup errors
    }
    try {
      await sound.unloadAsync();
    } catch {
      // ignore preview cleanup errors
    }
  }, []);

  const previewAudioTrack = React.useCallback(
    async (track: CreativeAudioTrack) => {
      if (audioPreviewTrackId === track.id) {
        await stopAudioPreview();
        return;
      }
      await stopAudioPreview();
      const requestId = audioPreviewRequestRef.current;
      setAudioPreviewTrackId(track.id);
      try {
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: false,
          playsInSilentModeIOS: true,
          shouldDuckAndroid: true,
          playThroughEarpieceAndroid: false
        });
        const sound = new Audio.Sound();
        await sound.loadAsync({ uri: track.previewUrl }, { shouldPlay: false, isLooping: true });
        if (audioPreviewRequestRef.current !== requestId) {
          await sound.unloadAsync().catch(() => {});
          return;
        }
        audioPreviewRef.current = sound;
        await sound.playAsync();
      } catch {
        if (audioPreviewRequestRef.current === requestId) {
          setAudioPreviewTrackId(null);
          setErrorText(t("createErrAudioPreview"));
        }
      }
    },
    [audioPreviewTrackId, stopAudioPreview]
  );

  const removeSelectedAudio = React.useCallback(() => {
    Keyboard.dismiss();
    setSelectedAudioTrackId(null);
    setAudioQuery("");
    setAudioSearchResults([]);
    setAudioSearchError("");
    setShowAudioPanel(false);
    void stopAudioPreview();
  }, [stopAudioPreview]);

  React.useEffect(() => {
    if (!visible) {
      setFullScreenCameraOpen(false);
      setShowCreativeTextPanel(false);
      setShowCreativeFilterPanel(false);
      setShowStickerPanel(false);
      setShowEditPanel(false);
      setShowAudioPanel(false);
      setShowAlbumPicker(false);
      void stopAudioPreview();
      return;
    }
    if (Platform.OS !== "web") {
      void Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
        interruptionModeIOS: InterruptionModeIOS.DoNotMix,
        interruptionModeAndroid: InterruptionModeAndroid.DoNotMix,
        shouldDuckAndroid: false,
        playThroughEarpieceAndroid: false
      });
    }
    setCreateType(initialType === "story" || initialType === "live" ? null : initialType);
    setCreateStep("preview");
    const entry = initialType ?? "story";
    setEntryType(entry);
    setEntryMultiSelect(entry === "post");
    setEntryCameraFacing(ImagePicker.CameraType.back);
    setEntryFlashOn(false);
    setEntryZoomLabel("1x");
    setEntryTimerSec(0);
    setEntryCountdown(null);
    if (entryCountdownIntervalRef.current) {
      clearInterval(entryCountdownIntervalRef.current);
      entryCountdownIntervalRef.current = null;
    }
    setPostPreviewResizeMode("cover");
    setEntryStoryTool("none");
    setEntryLeftRailExpanded(false);
    setFullScreenCameraOpen(false);
    setErrorText("");
    setPickedStoryVideoUri("");
    setPickedStoryAsset(null);
    setPickedStoryMediaType(null);
    setPickedPostAssets([]);
    setLiveMode(null);
    setLiveScheduleTopic(initialLiveTopic?.trim() || "");
    setLiveScheduleDate("");
    setLiveScheduleTime("");
    setShowLiveDatePicker(false);
    setShowLiveTimePicker(false);
    setShowLiveSetupSheet(false);
    setShowLiveTitleSheet(false);
    setLiveTitleDraft(initialLiveTopic?.trim() || "");
    liveDraftPostIdRef.current = null;
    liveServerPostIdRef.current = null;
    setLiveElapsedSeconds(0);
    setLiveKitHostRoomName("");
    setLiveKitHostTitle("");
    setLiveKitHostPostId(null);
    setLiveKitHostOpen(false);
    setCreativeFilter("none");
    setCreativeText("");
    setCreativeFont("classic");
    setCreativeTextColor("white");
    setCreativeTextBackground(false);
    setStoryTextPoint({ x: 0.5, y: 0.5 });
    setStoryMusicPoint({ x: 0.5, y: 0.9 });
    setStoryStickers([]);
    setSelectedStickerId(null);
    setShowCreativeTextPanel(false);
    setShowCreativeFilterPanel(false);
    setShowStickerPanel(false);
    setShowEditPanel(false);
    setShowAudioPanel(false);
    setSelectedAudioTrackId(null);
    setAudioPreviewTrackId(null);
    setAudioQuery("");
    setAudioSearchResults([]);
    setAudioSearchLoading(false);
    setAudioSearchError("");
    setComposedImageUri(null);
    setEntrySelectedIds([]);
    setCaptureEntryView("camera");
    setPostLocation("");
    setLocationDraft("");
    setShowLocationPanel(false);
    setTaggedPeople([]);
    setShowTagPeoplePanel(false);
    setTagSearchQuery("");
  }, [visible, initialType, initialLiveTopic, stopAudioPreview]);

  React.useEffect(() => {
    if (entryType !== "live") {
      setShowLiveSetupSheet(false);
      setShowLiveTitleSheet(false);
    }
  }, [entryType]);

  React.useEffect(() => {
    return () => {
      void stopAudioPreview();
    };
  }, [stopAudioPreview]);

  React.useEffect(() => {
    if (!showAudioPanel) return;
    const q = audioQuery.trim();
    if (q.length < 2) {
      setAudioSearchLoading(false);
      setAudioSearchError("");
      setAudioSearchResults([]);
      return;
    }
    let cancelled = false;
    const timeout = setTimeout(async () => {
      try {
        setAudioSearchLoading(true);
        setAudioSearchError("");
        const response = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=20`
        );
        const data = (await response.json()) as {
          results?: Array<{ trackId?: number; trackName?: string; artistName?: string; previewUrl?: string }>;
        };
        const tracks: CreativeAudioTrack[] = (data.results ?? [])
          .filter((item) => !!item.previewUrl && !!item.trackName)
          .map((item, idx) => ({
            id: `itunes-${item.trackId ?? `${item.trackName ?? "track"}-${idx}`}`,
            title: item.trackName ?? "Unknown",
            artist: item.artistName ?? "Unknown artist",
            previewUrl: item.previewUrl ?? ""
          }));
        if (!cancelled) setAudioSearchResults(tracks);
      } catch {
        if (!cancelled) {
          setAudioSearchResults([]);
          setAudioSearchError("Could not fetch songs. Check internet and try again.");
        }
      } finally {
        if (!cancelled) setAudioSearchLoading(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [audioQuery, showAudioPanel]);

  const selectedAlbumTitle =
    galleryAlbums.find((a) => a.id === (selectedAlbumId ?? recentsAlbumId()))?.title ?? "Recents";

  const refreshGallery = React.useCallback(async () => {
    if (Platform.OS === "web") {
      setGalleryAlbums(defaultGalleryAlbums());
      setRecentGridAssets([]);
      setGalleryHasMore(false);
      galleryEndCursorRef.current = null;
      return;
    }

    const refreshId = ++galleryRefreshIdRef.current;
    setGalleryLoading(true);
    try {
      const page = await fetchGalleryAssetsPage(selectedAlbumId, entryType);
      if (refreshId !== galleryRefreshIdRef.current) return;

      setRecentGridAssets(page.assets);
      setGalleryHasMore(page.hasNextPage);
      galleryEndCursorRef.current = page.endCursor;

      if (entryType === "post") {
        setEntrySelectedIds((prev) => {
          const kept = prev.filter((id) => page.assets.some((a) => a.id === id));
          if (kept.length) return kept;
          return defaultPostGallerySelection(page.assets);
        });
      }
    } catch {
      if (refreshId !== galleryRefreshIdRef.current) return;
      setRecentGridAssets([]);
      setGalleryHasMore(false);
      galleryEndCursorRef.current = null;
    } finally {
      if (refreshId === galleryRefreshIdRef.current) {
        setGalleryLoading(false);
      }
    }
  }, [entryType, selectedAlbumId]);

  const loadMoreGallery = React.useCallback(async () => {
    if (Platform.OS === "web" || galleryLoading || galleryLoadingMore || !galleryHasMore) return;
    const cursor = galleryEndCursorRef.current;
    if (!cursor) return;

    const refreshId = galleryRefreshIdRef.current;
    setGalleryLoadingMore(true);
    try {
      const page = await fetchGalleryAssetsPage(selectedAlbumId, entryType, { after: cursor });
      if (refreshId !== galleryRefreshIdRef.current) return;

      setRecentGridAssets((prev) => {
        const seen = new Set(prev.map((asset) => asset.id));
        const next = page.assets.filter((asset) => !seen.has(asset.id));
        return next.length ? [...prev, ...next] : prev;
      });
      setGalleryHasMore(page.hasNextPage);
      galleryEndCursorRef.current = page.endCursor;
    } catch {
      // Keep existing grid if pagination fails.
    } finally {
      if (refreshId === galleryRefreshIdRef.current) {
        setGalleryLoadingMore(false);
      }
    }
  }, [entryType, galleryHasMore, galleryLoading, galleryLoadingMore, selectedAlbumId]);

  const refreshGalleryAlbums = React.useCallback(async () => {
    if (Platform.OS === "web") {
      setGalleryAlbums(defaultGalleryAlbums());
      return;
    }
    try {
      const albums = await fetchGalleryAlbums();
      setGalleryAlbums(albums);
    } catch {
      setGalleryAlbums(defaultGalleryAlbums());
    }
  }, []);

  React.useEffect(() => {
    if (!visible || createType) return;
    const shouldPrefetchGallery = entryType === "post" || captureEntryView === "gallery";
    if (!shouldPrefetchGallery) return;
    void refreshGallery();
  }, [captureEntryView, createType, entryType, refreshGallery, visible]);

  // Re-fetch gallery when app returns to foreground (e.g. after iOS limited
  // access photo selection via system picker or "Select More Photos" prompt).
  React.useEffect(() => {
    if (!visible || Platform.OS !== "ios" || captureEntryView !== "gallery") return;
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        clearMediaLibraryPermissionCache();
        void refreshGallery();
      }
    });
    return () => sub.remove();
  }, [captureEntryView, visible, refreshGallery]);

  React.useEffect(() => {
    if (!showAlbumPicker || Platform.OS === "web") return;
    void refreshGalleryAlbums();
  }, [refreshGalleryAlbums, showAlbumPicker]);

  React.useEffect(() => {
    if (!visible) return;
    entryAutoRecordDoneRef.current = false;
    setEntryRecordSecondsLeft(REEL_MAX_RECORD_SECONDS);
  }, [visible]);

  React.useEffect(() => {
    if (entryType === "live") return;
    if (entryType === "post") {
      setCaptureEntryView("gallery");
      setEntrySelectedIds([]);
    } else {
      setCaptureEntryView("camera");
    }
  }, [entryType]);

  React.useEffect(() => {
    if (!showTagPeoplePanel) return;
    if (!token || !user?.id) {
      setFollowableUsers([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        setFollowableLoading(true);
        const network = await fetchSocialNetwork(token, Number(user.id));
        const merged: TaggedPerson[] = [];
        const seen = new Set<number>();
        for (const list of [network.following || [], network.followers || []]) {
          for (const person of list) {
            const raw = String(person.key || "").trim();
            if (!/^\d+$/.test(raw)) continue;
            const id = Number(raw);
            if (seen.has(id)) continue;
            seen.add(id);
            merged.push({ id, name: person.name });
          }
        }
        if (!cancelled) setFollowableUsers(merged);
      } catch {
        if (!cancelled) setFollowableUsers([]);
      } finally {
        if (!cancelled) setFollowableLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showTagPeoplePanel, token, user?.id]);

  const handleClose = () => {
    if (isSubmitting) return;
    setFullScreenCameraOpen(false);
    liveDraftPostIdRef.current = null;
    liveServerPostIdRef.current = null;
    setLiveKitHostOpen(false);
    setLiveKitHostPostId(null);
    setLiveKitHostRoomName("");
    setLiveKitHostTitle("");
    setLiveMode(null);
    setLiveScheduleTopic("");
    setLiveScheduleDate("");
    setLiveScheduleTime("");
    setShowLiveSetupSheet(false);
    setShowLiveTitleSheet(false);
    setShowLiveDatePicker(false);
    setShowLiveTimePicker(false);
    setLiveTitleDraft("");
    setEntryType("story");
    setCaptureEntryView("gallery");
    setCreateType(null);
    setErrorText("");
    setShowCreativeTextPanel(false);
    setShowCreativeFilterPanel(false);
    setShowStickerPanel(false);
    setShowEditPanel(false);
    setShowAudioPanel(false);
    void stopAudioPreview();
    setFarmingTopicId(null);
    setFarmingConfirmed(false);
    onClose();
  };

  const handleHostLiveSessionEnded = (postId: number, update?: Partial<HomePost>) => {
    onVideoPosted?.({ id: postId, liveStatus: "ended", liveViewerCount: 0, ...update } as HomePost);
    handleClose();
  };

  const startPostFromEntry = () => {
    if (pickedPostAssets.length) {
      setCreateType("post");
      setCreateStep("compose");
      return;
    }
    const selected = entrySelectedIds
      .map((id) => recentGridAssets.find((a) => a.id === id))
      .filter((a): a is GalleryGridAsset => !!a);
    if (!selected.length) {
      setErrorText(t("createErrSelectPhoto"));
      return;
    }
    const assets: ImagePicker.ImagePickerAsset[] = selected.map((a) => ({
      uri: a.uri,
      width: 0,
      height: 0,
      fileName: a.filename,
      duration: a.duration ?? undefined,
      type: a.mediaType === "video" ? "video" : "image",
      mimeType: a.mediaType === "video" ? "video/mp4" : "image/jpeg"
    }));
    setPickedPostAssets(assets);
    setCreateType("post");
    setCreateStep("compose");
  };

  const onEntryPressAsset = (asset: GalleryGridAsset) => {
    setErrorText("");
    setEntrySelectedIds((prev) => {
      if (!entryMultiSelect) return [asset.id];
      if (prev.includes(asset.id)) return prev.filter((id) => id !== asset.id);
      if (prev.length >= 10) return prev;
      return [...prev, asset.id];
    });
    // Instagram-style: bring the preview back into view after picking.
    requestAnimationFrame(() => {
      postGalleryListRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  };

  const pickStoryFromGallery = (asset: GalleryGridAsset) => {
    setErrorText("");
    const pickerAsset = {
      uri: asset.uri,
      type: asset.mediaType,
      fileName: asset.filename,
      duration: asset.duration
    } as ImagePicker.ImagePickerAsset;
    applyPickedMediaToFlow([pickerAsset]);
  };

  async function snapshotComposedImage(): Promise<string | null> {
    if (!previewCaptureRef.current) return null;
    try {
      await new Promise((r) => setTimeout(r, Platform.OS === "web" ? 120 : 80));
      const uri = await captureRef(previewCaptureRef, {
        format: "jpg",
        quality: 0.9,
        result: "tmpfile"
      });
      return uri || null;
    } catch {
      return null;
    }
  }

  const storyDrag: CreativeDragProps = {
    textPoint: storyTextPoint,
    onTextMove: setStoryTextPoint,
    onTextPress: () => openCreativePanel("text"),
    onTextRemove: () => {
      setCreativeText("");
      setStoryTextPoint({ x: 0.5, y: 0.5 });
    },
    stickers: storyStickers,
    onStickerMove: (id, p) => setStoryStickers((prev) => prev.map((s) => (s.id === id ? { ...s, ...p } : s))),
    onStickerPress: (id) => setSelectedStickerId(id),
    onStickerRemove: (id) => {
      setStoryStickers((prev) => prev.filter((s) => s.id !== id));
      setSelectedStickerId((cur) => (cur === id ? null : cur));
    },
    musicPoint: storyMusicPoint,
    onMusicMove: setStoryMusicPoint
  };
  const selectedSticker = storyStickers.find((s) => s.id === selectedStickerId) ?? null;

  const proceedToCompose = async () => {
    let composed: string | null = null;
    if (pickedPostAssets.length === 1) {
      const a = pickedPostAssets[0];
      if (shouldUseImageUpload(a.uri, a) && (creativeText.trim() || creativeFilter !== "none" || storyStickers.length > 0)) {
        composed = await snapshotComposedImage();
      }
    }
    setComposedImageUri(composed);
    setCreateStep("compose");
  };

  const renderCreativeToolbar = () => (
    <View style={[styles.igLeftTools, styles.igLeftToolsElevated]} pointerEvents="box-none">
      <Pressable
        onPress={() => {
          openCreativePanel("text");
        }}
        hitSlop={8}
      >
        <Text style={[styles.igLeftToolText, creativeText.trim().length > 0 ? styles.igLeftToolActive : null]}>Aa</Text>
      </Pressable>
      <Pressable
        onPress={() => {
          openCreativePanel("filter");
        }}
        hitSlop={8}
      >
        <Ionicons name="infinite-outline" size={26} color={creativeFilter !== "none" ? "#7dd3fc" : "#fff"} />
      </Pressable>
      <Pressable
        onPress={() => {
          openCreativePanel("overlay");
        }}
        hitSlop={8}
      >
        <Ionicons name="sparkles-outline" size={24} color="#fff" />
      </Pressable>
    </View>
  );

  const mediaTypeForEntry = () => {
    if (entryType === "live") return ImagePicker.MediaTypeOptions.Videos;
    if (entryType === "reel") return ImagePicker.MediaTypeOptions.Videos;
    return ImagePicker.MediaTypeOptions.All;
  };

  const cameraCaptureMode = (): InAppCameraCaptureMode => {
    if (entryType === "reel" || entryType === "live") return "video";
    return "any";
  };

  const openNativeCameraPicker = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setErrorText("Camera permission is required.");
      return;
    }
    await new Promise<void>((resolve) => {
      InteractionManager.runAfterInteractions(() => resolve());
    });
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: mediaTypeForEntry(),
      quality: 0.9,
      cameraType: entryCameraFacing,
      ...(Platform.OS === "ios"
        ? { presentationStyle: ImagePicker.UIImagePickerPresentationStyle.OVER_FULL_SCREEN }
        : {})
    });
    if (!result.canceled && result.assets[0]) {
      applyPickedMediaToFlow([result.assets[0]]);
    }
  };

  const openEntryCameraWeb = async () => {
    try {
      const result = await launchWebCameraAsyncWithFacing({
        mediaTypes: mediaTypeForEntry(),
        cameraType: entryCameraFacing
      });
      if (!result.canceled && result.assets?.[0]) {
        applyPickedMediaToFlow([result.assets[0]]);
      }
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : "Camera failed.");
    }
  };

  const openFullScreenCamera = () => {
    setErrorText("");
    if (entryType === "live") {
      if (Platform.OS === "web") {
        setFullScreenCameraOpen(true);
        return;
      }
      setCaptureEntryView("camera");
      setCreateType(null);
      return;
    }
    if (Platform.OS === "web") {
      setFullScreenCameraOpen(true);
      return;
    }
    if (!isInAppCameraSupported()) {
      void openNativeCameraPicker();
      return;
    }
    setFullScreenCameraOpen(true);
  };

  const applyPickedMediaToFlow = (assets: ImagePicker.ImagePickerAsset[]) => {
    if (!assets.length) return;
    const first = assets[0];
    const uri = first.uri ?? "";
    if (!uri) return;
    if (entryType === "story") {
      setPickedStoryVideoUri(uri);
      setPickedStoryAsset(first);
      setPickedStoryMediaType(shouldUseImageUpload(uri, first) ? "image" : "video");
      setCreateType("story");
      setCreateStep("preview");
      if (entryStoryTool === "create") setShowCreativeTextPanel(true);
      return;
    }
    if (entryType === "reel") {
      if (shouldUseImageUpload(uri, first)) {
        setErrorText(t("createErrReelVideoOnly"));
        return;
      }
      setPickedPostAssets([first]);
      setCreateType("reel");
      setCreateStep("preview");
      return;
    }
    if (entryType === "post") {
      const gridIds = assets
        .map((a) => recentGridAssets.find((g) => g.uri === a.uri)?.id)
        .filter((id): id is string => !!id);
      if (gridIds.length === assets.length) {
        setEntrySelectedIds(gridIds);
        setPickedPostAssets([]);
      } else {
        setPickedPostAssets(assets);
        setEntrySelectedIds([]);
      }
      setCaptureEntryView("gallery");
      setCreateType(null);
      setCreateStep("preview");
      return;
    }
  };

  /** POST grid camera cell → inline live camera (not gallery / file picker). */
  const openPostInlineCamera = () => {
    setErrorText("");
    setCaptureEntryView("camera");
  };

  const publishLiveRecording = async (asset: ImagePicker.ImagePickerAsset) => {
    if (!asset?.uri) return;
    setSubmitting(true);
    setErrorText("");
    try {
      let derivedThumb: string | undefined;
      derivedThumb = await uploadVideoThumbnailFromUri(asset.uri, uploadImageFile);
      const { url: mediaUrl } = await uploadPickedMedia(asset.uri, asset);
      const liveCaption = caption.trim() || liveScheduleTopic.trim() || "Live stream";
      const { post: newPost } =
        token && liveServerPostIdRef.current
          ? await updateHomePostLiveVideo(token, liveServerPostIdRef.current, {
              videoUrl: mediaUrl,
              thumbnailUrl: derivedThumb
            })
          : await createHomePost(
              {
                userId: user?.id,
                userName: user?.fullName?.trim() || "Farmer",
                location: user?.locationLabel?.trim() || "Unknown",
                caption: `[LIVE] ${liveCaption}`,
                videoUrl: mediaUrl,
                thumbnailUrl: derivedThumb
              },
              token ?? null
            );
      onVideoPosted?.(newPost);
      liveDraftPostIdRef.current = null;
      liveServerPostIdRef.current = null;
      setLiveMode(null);
      setCreateType(null);
      setCaption("");
      setLiveScheduleTopic("");
      setLiveElapsedSeconds(0);
      onClose();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : "Failed to publish live recording.");
    } finally {
      setSubmitting(false);
    }
  };

  const publishActiveLiveDraft = React.useCallback(async () => {
    if (liveDraftPostIdRef.current != null) return;
    const now = new Date().toISOString();
    const draftId = -Date.now();
    liveDraftPostIdRef.current = draftId;
    const draft: HomePost = {
      id: draftId,
      userId: user?.id ?? null,
      userName: user?.fullName?.trim() || "Farmer",
      location: user?.locationLabel?.trim() || "Unknown",
      caption: `[LIVE] ${caption.trim() || liveScheduleTopic.trim() || "Live stream"}`,
      likesCount: 0,
      commentsCount: 0,
      videoUrl: null,
      imageUrl: null,
      imageUrls: [],
      createdAt: now,
      authorAvatarUrl: user?.avatarUrl ?? null,
      liveStatus: "active",
      liveViewerCount: 0,
      liveStartedAt: now
    };
    onVideoPosted?.(draft);
    if (!token) return;
    try {
      const { post } = await createHomePost(
        {
          userId: user?.id,
          userName: user?.fullName?.trim() || "Farmer",
          location: user?.locationLabel?.trim() || "Unknown",
          caption: draft.caption
        },
        token
      );
      liveServerPostIdRef.current = post.id;
      onVideoPosted?.({ ...post, liveStatus: "active", liveViewerCount: 0, liveStartedAt: post.createdAt });
    } catch {
      // Keep the local live session running even if follower notification fails.
    }
  }, [caption, liveScheduleTopic, onVideoPosted, token, user?.avatarUrl, user?.fullName, user?.id, user?.locationLabel]);

  const stopEntryVideoRecording = React.useCallback(async () => {
    if (entryAutoRecordDoneRef.current) return;
    if (Platform.OS === "web") return;
    if (!entryCameraRef.current?.isRecording()) return;
    try {
      const video = await entryCameraRef.current.stopRecording();
      setEntryRecordSecondsLeft(REEL_MAX_RECORD_SECONDS);
      if (!video?.uri) {
        setErrorText("Could not save video.");
        return;
      }
      if (entryType === "live") {
        void publishLiveRecording({ uri: video.uri, type: "video", width: 0, height: 0 } as ImagePicker.ImagePickerAsset);
        return;
      }
      entryAutoRecordDoneRef.current = true;
      applyPickedMediaToFlow([
        { uri: video.uri, type: "video", width: 0, height: 0 } as ImagePicker.ImagePickerAsset
      ]);
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : "Video capture failed.");
    }
  }, [entryType]);

  const startEntryVideoRecording = React.useCallback(async () => {
    if (entryAutoRecordDoneRef.current) return;
    if (entryCameraRef.current?.isRecording()) return;
    entryAutoRecordDoneRef.current = false;
    setErrorText("");
    if (Platform.OS === "web") {
      openFullScreenCamera();
      return;
    }
    try {
      setEntryRecordSecondsLeft(REEL_MAX_RECORD_SECONDS);
      await entryCameraRef.current?.startRecording({
        maxDurationSec: entryType === "reel" || entryType === "live" ? REEL_MAX_RECORD_SECONDS : 90
      });
    } catch (e) {
      setEntryRecordSecondsLeft(REEL_MAX_RECORD_SECONDS);
      setErrorText(e instanceof Error ? e.message : "Could not start recording.");
    }
  }, [entryType]);

  const captureEntryPhoto = async () => {
    if (entryType === "reel") return;
    if (Platform.OS === "web") {
      void openEntryCameraWeb();
      return;
    }
    try {
      const photo = await entryCameraRef.current?.takePictureAsync({ quality: 0.9 });
      if (!photo?.uri) {
        setErrorText(t("createErrCapturePhoto"));
        return;
      }
      applyPickedMediaToFlow([
        {
          uri: photo.uri,
          type: "image",
          width: photo.width ?? 0,
          height: photo.height ?? 0
        } as ImagePicker.ImagePickerAsset
      ]);
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : "Photo capture failed.");
    }
  };

  const startLiveRecordingFromSheet = () => {
    setErrorText("");
    void startLiveKitHostFromSheet();
  };

  const startLiveKitHostFromSheet = async (topicOverride?: string, scheduleIdOverride?: number) => {
    if (!token) {
      setErrorText("Please log in to start live.");
      return;
    }
    setSubmitting(true);
    try {
      const liveCaption = (topicOverride || liveScheduleTopic.trim() || liveTitleDraft.trim() || caption.trim() || "Live stream");
      const { post } = await createHomePost(
        {
          userId: user?.id,
          userName: user?.fullName?.trim() || "Farmer",
          location: user?.locationLabel?.trim() || "Unknown",
          caption: `[LIVE] ${liveCaption}`
        },
        token
      );
      const activePost: HomePost = {
        ...post,
        liveStatus: "active",
        liveStartedAt: post.createdAt,
        liveViewerCount: 0,
        liveRoomName: post.liveRoomName || `agrovibes-live-${post.id}`
      };
      const scheduleId = scheduleIdOverride ?? scheduledLiveId;
      if (scheduleId) {
        try {
          await startScheduledLiveSession(token, scheduleId, post.id);
        } catch {
          // Live can still proceed if schedule status update fails.
        }
      }
      liveServerPostIdRef.current = post.id;
      liveDraftPostIdRef.current = post.id;
      setLiveKitHostPostId(post.id);
      setLiveKitHostSharePost(activePost);
      onVideoPosted?.(activePost);
      setLiveKitHostRoomName(activePost.liveRoomName || `agrovibes-live-${post.id}`);
      setLiveKitHostTitle(liveCaption);
      setLiveHostCameraFacing(entryCameraFacing === ImagePicker.CameraType.front ? "front" : "back");
      setLiveKitHostOpen(true);
      setCreateType(null);
      setLiveMode(null);
      setCaption("");
      setLiveScheduleTopic("");
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : "Could not start live.");
    } finally {
      setSubmitting(false);
    }
  };

  const autoStartLiveRef = React.useRef(false);
  React.useEffect(() => {
    if (!visible) {
      autoStartLiveRef.current = false;
      return;
    }
    if (!autoStartLive || !initialLiveTopic?.trim() || autoStartLiveRef.current) return;
    autoStartLiveRef.current = true;
    const topic = initialLiveTopic.trim();
    setLiveScheduleTopic(topic);
    setLiveTitleDraft(topic);
    const timer = setTimeout(() => {
      void startLiveKitHostFromSheet(topic, scheduledLiveId);
    }, 150);
    return () => clearTimeout(timer);
  }, [visible, autoStartLive, initialLiveTopic, scheduledLiveId]);

  const submitLiveSetup = async () => {
    setErrorText("");
    if (!liveMode) {
      setErrorText(t("createErrChooseOption"));
      return;
    }
    if (liveMode === "schedule") {
      const topic = liveScheduleTopic.trim() || liveTitleDraft.trim() || caption.trim();
      const rawDate = liveScheduleDate.trim();
      const rawTime = liveScheduleTime.trim();
      if (!topic || !rawDate || !rawTime) {
        setErrorText("Enter live topic, date and time.");
        return;
      }
      const scheduledAt = new Date(`${rawDate}T${rawTime}`);
      if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
        setErrorText("Choose a future date and time.");
        return;
      }
      if (!token) {
        setErrorText("Please log in to schedule a live.");
        return;
      }
      setSubmitting(true);
      try {
        const result = await scheduleLiveSession(token, { topic, scheduledAt: scheduledAt.toISOString() });
        const reminderNote = result.reminderScheduled
          ? ` Followers get a reminder 10 minutes before. You will get a reminder at the scheduled time.`
          : ` Followers were notified now. You will get a reminder at the scheduled time.`;
        Alert.alert("Live scheduled", `Your live is set for ${scheduledAt.toLocaleString()}.${reminderNote}`);
        setShowLiveSetupSheet(false);
        setLiveMode(null);
        setLiveScheduleTopic("");
        setLiveScheduleDate("");
        setLiveScheduleTime("");
        setLiveTitleDraft("");
        setShowLiveDatePicker(false);
        setShowLiveTimePicker(false);
        onClose();
      } catch (e) {
        setErrorText(e instanceof Error ? e.message : "Could not schedule live.");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    setShowLiveSetupSheet(false);
    await startLiveKitHostFromSheet();
  };

  const clearEntryCountdown = React.useCallback(() => {
    if (entryCountdownIntervalRef.current) {
      clearInterval(entryCountdownIntervalRef.current);
      entryCountdownIntervalRef.current = null;
    }
    setEntryCountdown(null);
  }, []);

  React.useEffect(() => () => clearEntryCountdown(), [clearEntryCountdown]);

  React.useEffect(() => {
    clearEntryCountdown();
  }, [entryType, clearEntryCountdown]);

  const fireEntryShutterAction = () => {
    if (entryType === "live") {
      setLiveMode((prev) => prev || "now");
      setShowLiveTitleSheet(false);
      setShowLiveSetupSheet(true);
      return;
    }
    if (entryType === "reel") {
      if (entryIsRecording) void stopEntryVideoRecording();
      else void startEntryVideoRecording();
      return;
    }
    void captureEntryPhoto();
  };

  const handleEntryShutterPress = () => {
    setErrorText("");
    if (entryType === "live") {
      fireEntryShutterAction();
      return;
    }
    if (entryShutterLongPressRef.current) {
      entryShutterLongPressRef.current = false;
      return;
    }
    // Tap during countdown cancels (Instagram-style).
    if (entryCountdown != null) {
      clearEntryCountdown();
      return;
    }
    if (entryTimerSec > 0 && !entryIsRecording) {
      let left = entryTimerSec;
      setEntryCountdown(left);
      entryCountdownIntervalRef.current = setInterval(() => {
        left -= 1;
        if (left <= 0) {
          clearEntryCountdown();
          fireEntryShutterAction();
          return;
        }
        setEntryCountdown(left);
      }, 1000);
      return;
    }
    fireEntryShutterAction();
  };

  const handleEntryShutterLongPress = async () => {
    setErrorText("");
    if (entryType === "live") return;
    entryShutterLongPressRef.current = true;
    if (entryType === "reel") {
      if (!entryIsRecording) await startEntryVideoRecording();
      return;
    }
    if (Platform.OS === "web") {
      openFullScreenCamera();
      return;
    }
    try {
      await entryCameraRef.current?.startRecording({
        maxDurationSec: 90
      });
    } catch (e) {
      entryShutterLongPressRef.current = false;
      setErrorText(e instanceof Error ? e.message : "Could not start recording.");
    }
  };

  const handleEntryShutterRelease = async () => {
    entryShutterLongPressRef.current = false;
    if (entryType === "reel") return;
    if (entryAutoRecordDoneRef.current) return;
    if (!entryCameraRef.current?.isRecording()) return;
    if (Platform.OS === "web") return;
    try {
      const video = await entryCameraRef.current.stopRecording();
      if (!video?.uri) {
        setErrorText("Could not save video.");
        return;
      }
      if (entryType === "live") {
        void publishLiveRecording({ uri: video.uri, type: "video", width: 0, height: 0 } as ImagePicker.ImagePickerAsset);
        return;
      }
      applyPickedMediaToFlow([
        { uri: video.uri, type: "video", width: 0, height: 0 } as ImagePicker.ImagePickerAsset
      ]);
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : "Video capture failed.");
    }
  };

  const onInlineAutoRecordFinished = (payload: { uri: string }) => {
    if (entryAutoRecordDoneRef.current) return;
    entryAutoRecordDoneRef.current = true;
    entryShutterLongPressRef.current = false;
    setEntryRecordSecondsLeft(0);
    if (entryType === "live") {
      void publishLiveRecording({ uri: payload.uri, type: "video", width: 0, height: 0 } as ImagePicker.ImagePickerAsset);
      return;
    }
    applyPickedMediaToFlow([
      { uri: payload.uri, type: "video", width: 0, height: 0 } as ImagePicker.ImagePickerAsset
    ]);
  };

  const onEntryRecordingChange = React.useCallback((recording: boolean) => {
    setEntryIsRecording(recording);
    if (recording) setEntryRecordSecondsLeft(REEL_MAX_RECORD_SECONDS);
    if (recording && entryType === "live") publishActiveLiveDraft();
  }, [entryType, publishActiveLiveDraft]);

  React.useEffect(() => {
    if (!entryIsRecording || entryType !== "reel") return;
    const timer = setInterval(() => {
      setEntryRecordSecondsLeft((prev) => {
        if (prev <= 1) {
          void stopEntryVideoRecording();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [entryIsRecording, entryType, stopEntryVideoRecording]);

  React.useEffect(() => {
    if (!entryIsRecording || entryType !== "live") return;
    setLiveElapsedSeconds(0);
    const timer = setInterval(() => setLiveElapsedSeconds((prev) => prev + 1), 1000);
    return () => clearInterval(timer);
  }, [entryIsRecording, entryType]);

  const onCaptureGalleryAsset = (asset: GalleryGridAsset) => {
    if (entryType === "reel" && asset.mediaType !== "video") {
      setErrorText(t("createErrReelVideoOnlyShort"));
      return;
    }
    pickStoryFromGallery(asset);
  };

  const launchWebOrNativeImageLibrary = async () => {
    const allowMulti = entryType === "post";
    if (Platform.OS !== "web") {
      const access = await ensureMediaLibraryAccess();
      if (!access.granted) {
        if (!access.canAskAgain) {
          Alert.alert(t("permissionNeeded"), t("createErrMediaPerm"), [
            { text: "Cancel", style: "cancel" },
            { text: "Settings", onPress: () => void Linking.openSettings() }
          ]);
        } else {
          setErrorText(t("createErrMediaPerm"));
        }
        return;
      }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: mediaTypeForEntry(),
      allowsMultipleSelection: allowMulti,
      selectionLimit: allowMulti ? 10 : 1,
      quality: 1
    });
    if (!result.canceled && result.assets.length) {
      setErrorText("");
      applyPickedMediaToFlow(result.assets);
    }
  };

  const openEntryGallery = async () => {
    setErrorText("");
    if (entryType === "live") {
      setErrorText("Live supports camera video only.");
      return;
    }
    // expo-media-library is native-only; web uses the browser file picker.
    if (Platform.OS === "web") {
      await launchWebOrNativeImageLibrary();
      return;
    }
    if (entryType === "story" || entryType === "reel") {
      const access = await ensureMediaLibraryAccess();
      if (!access.granted) {
        if (!access.canAskAgain) {
          Alert.alert(t("permissionNeeded"), t("createErrMediaPerm"), [
            { text: "Cancel", style: "cancel" },
            { text: "Settings", onPress: () => void Linking.openSettings() }
          ]);
        }
        await launchWebOrNativeImageLibrary();
        return;
      }
      // iOS limited access: MediaLibrary only returns pre-selected photos.
      // Use the system image picker which correctly shows the limited photo set.
      if (Platform.OS === "ios" && access.limited) {
        await launchWebOrNativeImageLibrary();
        return;
      }
      setCaptureEntryView("gallery");
      void refreshGallery();
      return;
    }
    if (entryType === "post") {
      if ((Platform.OS as string) === "web") {
        await launchWebOrNativeImageLibrary();
        return;
      }
      const access = await ensureMediaLibraryAccess();
      if (!access.granted) {
        if (!access.canAskAgain) {
          Alert.alert(t("permissionNeeded"), t("createErrMediaPerm"), [
            { text: "Cancel", style: "cancel" },
            { text: "Settings", onPress: () => void Linking.openSettings() }
          ]);
        }
        await launchWebOrNativeImageLibrary();
        return;
      }
      // iOS limited access: MediaLibrary only returns pre-selected photos.
      // Use the system image picker which correctly shows the limited photo set.
      if (Platform.OS === "ios" && access.limited) {
        await launchWebOrNativeImageLibrary();
        return;
      }
      setCaptureEntryView("gallery");
      void refreshGallery();
      return;
    }
    await launchWebOrNativeImageLibrary();
  };

  const submitPostVideo = async () => {
    setSubmitting(true);
    setErrorText("");
    let createdFeedPost: HomePost | undefined;
    try {
      if (createType === "live") {
        if (!liveMode) {
          setErrorText(t("createErrChooseOption"));
          setSubmitting(false);
          return;
        }
        if (liveMode === "schedule") {
          const topic = liveScheduleTopic.trim() || caption.trim();
          const rawDate = liveScheduleDate.trim();
          const rawTime = liveScheduleTime.trim();
          if (!topic || !rawDate || !rawTime) {
            setErrorText("Enter live topic, date and time.");
            setSubmitting(false);
            return;
          }
          const scheduledAt = new Date(`${rawDate}T${rawTime}`);
          if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
            setErrorText("Choose a future date and time.");
            setSubmitting(false);
            return;
          }
          if (!token) {
            setErrorText("Please log in to schedule a live.");
            setSubmitting(false);
            return;
          }
          const result = await scheduleLiveSession(token, { topic, scheduledAt: scheduledAt.toISOString() });
          const reminderNote = result.reminderScheduled
            ? ` Followers get a reminder 10 minutes before. You will get a reminder at the scheduled time.`
            : ` Followers were notified now. You will get a reminder at the scheduled time.`;
          Alert.alert("Live scheduled", `Your live is set for ${scheduledAt.toLocaleString()}.${reminderNote}`);
          setSubmitting(false);
          setLiveMode(null);
          setLiveScheduleTopic("");
          setLiveScheduleDate("");
          setLiveScheduleTime("");
          setShowLiveDatePicker(false);
          setShowLiveTimePicker(false);
          setCreateType(null);
          onClose();
          return;
        }
        setSubmitting(false);
        startLiveRecordingFromSheet();
        return;
      } else if (createType === "story") {
        if (!pickedStoryVideoUri) {
          setErrorText(t("createErrStoryMedia"));
          setSubmitting(false);
          return;
        }
        const storyIsImage = shouldUseImageUpload(pickedStoryVideoUri, pickedStoryAsset);
        let storyUri = pickedStoryVideoUri;
        let storyAssetForUpload: ImagePicker.ImagePickerAsset | undefined = pickedStoryAsset ?? undefined;
        const hasStoryOverlays = !!creativeText.trim() || storyStickers.length > 0;
        if (storyIsImage && (hasStoryOverlays || creativeFilter !== "none" || selectedAudioLabel)) {
          // Image stories bake the dragged text/stickers into the uploaded picture.
          const snap = await snapshotComposedImage();
          if (snap) {
            storyUri = snap;
            storyAssetForUpload = pickedStoryAsset ? { ...pickedStoryAsset, uri: snap } : ({ uri: snap } as ImagePicker.ImagePickerAsset);
          }
        }
        if (!storyIsImage) await validateVideoSize(storyUri, 30);
        const { url: storyUrl } = await uploadPickedMedia(storyUri, storyAssetForUpload);
        // Video can't be baked on-device, so overlays + their positions ride along as metadata.
        const videoStoryMeta =
          !storyIsImage && hasStoryOverlays
            ? {
                creativeMeta: {
                  text: creativeText.trim(),
                  textColor: creativeTextColorHex(creativeTextColor).toLowerCase(),
                  textBackground: creativeTextBackground,
                  textX: storyTextPoint.x,
                  textY: storyTextPoint.y,
                  stickers: storyStickers,
                  fit: "contain" as const
                }
              }
            : {};
        await createHomeStory({
          userName: user?.fullName?.trim() || "Farmer",
          district: user?.locationLabel?.trim() || "Unknown",
          ...(selectedAudioLabel ? { musicLabel: selectedAudioLabel } : {}),
          ...(storyIsImage ? { imageUrl: storyUrl } : { videoUrl: storyUrl }),
          ...videoStoryMeta
        }, token ?? null);
      } else {
        if (!caption.trim()) {
          setErrorText(t("createErrCaptionRequired"));
          setSubmitting(false);
          return;
        }
        const farmingCheck = evaluateFarmingPostPolicy({
          caption: caption.trim(),
          farmingTopicId,
          farmingConfirmed
        });
        if (!farmingCheck.ok) {
          const message =
            farmingCheck.code === "topic_required"
              ? t("farmingTopicRequired")
              : farmingCheck.code === "confirm_required"
                ? t("farmingConfirmRequired")
                : t("farmingOffTopicMsg");
          setErrorText(message);
          if (farmingCheck.code === "off_topic") {
            Alert.alert(t("farmingOffTopicTitle"), message);
          }
          setSubmitting(false);
          return;
        }
        const assets = [...pickedPostAssets];
        if (!assets.length) {
          setErrorText(createType === "reel" ? t("createErrReelMedia") : t("createErrPostMedia"));
          setSubmitting(false);
          return;
        }
        if (createType === "reel" && assets.length > 1) {
          setErrorText(t("createErrReelSingleVideo"));
          setSubmitting(false);
          return;
        }
        const images = assets.filter((a) => shouldUseImageUpload(a.uri, a));
        const videos = assets.filter((a) => !shouldUseImageUpload(a.uri, a));
        if (createType === "reel" && (videos.length !== 1 || images.length > 0)) {
          setErrorText(t("createErrUploadReel"));
          setSubmitting(false);
          return;
        }
        const resolvedLocation =
          postLocation.trim() || user?.locationLabel?.trim() || "Unknown";
        const taggedIds = taggedPeople.map((p) => p.id);
        const singleVideoPost = videos.length === 1 && images.length === 0 && assets.length === 1;
        if (createType === "reel" || singleVideoPost) {
          const v = videos[0];
          const { url: mediaUrl } = await uploadPickedMedia(v.uri, v);
          let derivedThumb: string | undefined = thumbnailUrl.trim() || undefined;
          if (!derivedThumb) {
            derivedThumb = await uploadVideoThumbnailFromUri(v.uri, uploadImageFile);
          }
          const reelAudio =
            createType === "reel" && selectedAudioTrackId && selectedAudioTrack
              ? {
                  musicLabel: `${selectedAudioTrack.title} · ${selectedAudioTrack.artist}`.slice(0, 240),
                  musicAudioUrl: selectedAudioTrack.previewUrl
                }
              : {};
          const reelCreative =
            createType === "reel" &&
            (creativeFilter !== "none" ||
              creativeText.trim() ||
              creativeTextBackground ||
              creativeTextColor !== "white" ||
              creativeFont !== "classic" ||
              storyStickers.length > 0)
              ? {
                  creativeMeta: {
                    filter: creativeFilter,
                    overlayText: creativeText.trim(),
                    textColor: creativeTextColor,
                    textBackground: creativeTextBackground,
                    font: creativeFont,
                    ...(storyStickers.length ? { stickers: storyStickers } : {})
                  }
                }
              : singleVideoPost && storyStickers.length > 0
                ? { creativeMeta: { stickers: storyStickers } }
                : {};
          const { post: newPost } = await createHomePost(
            {
              userId: user?.id,
              userName: user?.fullName?.trim() || "Farmer",
              location: resolvedLocation,
              caption: createType ? `[${createType.toUpperCase()}] ${caption.trim()}` : caption.trim(),
              videoUrl: mediaUrl,
              thumbnailUrl: derivedThumb,
              farmingTopic: farmingTopicId || undefined,
              farmingConfirmed: true,
              ...(taggedIds.length ? { taggedUserIds: taggedIds } : {}),
              ...reelAudio,
              ...reelCreative
            },
            token ?? null
          );
          createdFeedPost = newPost;
        } else {
          const urls: string[] = [];
          for (let i = 0; i < assets.length; i++) {
            const item = assets[i];
            const isImage = shouldUseImageUpload(item.uri, item);
            const uri = isImage && i === 0 && composedImageUri ? composedImageUri : item.uri;
            const meta = isImage && i === 0 && composedImageUri ? { ...item, uri: composedImageUri } : item;
            const { url } = await uploadPickedMedia(uri, meta);
            urls.push(url);
          }
          if (!urls.length) {
            setErrorText(t("createErrUploadImages"));
            setSubmitting(false);
            return;
          }
          const firstImageUrl = assets.findIndex((a) => shouldUseImageUpload(a.uri, a));
          const { post: newPost } = await createHomePost(
            {
              userId: user?.id,
              userName: user?.fullName?.trim() || "Farmer",
              location: resolvedLocation,
              caption: createType ? `[${createType.toUpperCase()}] ${caption.trim()}` : caption.trim(),
              imageUrl: firstImageUrl >= 0 ? urls[firstImageUrl] : urls[0],
              imageUrls: urls,
              farmingTopic: farmingTopicId || undefined,
              farmingConfirmed: true,
              ...(taggedIds.length ? { taggedUserIds: taggedIds } : {})
            },
            token ?? null
          );
          createdFeedPost = newPost;
        }
      }
      setCreateType(null);
      setCreateStep("preview");
      setCaption("");
      setFarmingTopicId(null);
      setFarmingConfirmed(false);
      setVideoUrl("");
      setThumbnailUrl("");
      setPickedStoryMediaType(null);
      setPickedStoryAsset(null);
      setPickedPostAssets([]);
      setComposedImageUri(null);
      setPostLocation("");
      setTaggedPeople([]);
      onVideoPosted?.(createdFeedPost);
      onClose();
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : t("createErrPublish"));
    } finally {
      setSubmitting(false);
    }
  };

  const previewWidth = Dimensions.get("window").width - 32;
  const selectedEntryAsset =
    recentGridAssets.find((a) => a.id === entrySelectedIds[0]) ??
    recentGridAssets[0] ??
    (pickedPostAssets[0]?.uri
      ? {
          id: "picked-preview",
          uri: pickedPostAssets[0].uri,
          mediaType: shouldUseImageUpload(pickedPostAssets[0].uri, pickedPostAssets[0]) ? ("image" as const) : ("video" as const),
          filename: pickedPostAssets[0].fileName,
          duration: pickedPostAssets[0].duration ?? undefined
        }
      : null);
  const canProceedFromPostEntry = entrySelectedIds.length > 0 || pickedPostAssets.length > 0;

  const postGridData = React.useMemo(
    () => [{ id: CAMERA_GRID_ID, isCamera: true as const }, ...recentGridAssets],
    [recentGridAssets]
  );
  const galleryListProps = React.useMemo(
    () => ({
      initialNumToRender: 16,
      maxToRenderPerBatch: 12,
      windowSize: 5,
      removeClippedSubviews: Platform.OS === "android",
      onEndReachedThreshold: 0.4,
      onEndReached: () => {
        void loadMoreGallery();
      }
    }),
    [loadMoreGallery]
  );
  const selectedUri = createType === "story" ? pickedStoryVideoUri : pickedPostAssets[0]?.uri ?? "";
  const postFirst = pickedPostAssets[0];
  const isSelectedVideo =
    createType === "story"
      ? !shouldUseImageUpload(pickedStoryVideoUri, pickedStoryAsset ?? undefined)
      : pickedPostAssets.length === 1 && !!postFirst && !shouldUseImageUpload(postFirst.uri, postFirst);
  const canProceedFromPreview =
    (createType === "story" ? !!selectedUri : pickedPostAssets.length > 0) || createType === "live";
  const previewTitle =
    createType === "reel"
      ? t("createPreviewReel")
      : createType === "post"
        ? t("createPreviewPost")
        : createType === "story"
          ? t("createPreviewStory")
          : t("createPreviewTitle");
  const audioTracksToShow = audioQuery.trim().length >= 2 ? audioSearchResults : AUDIO_TRACKS;
  const selectedAudioTrack =
    [...audioSearchResults, ...AUDIO_TRACKS].find((t) => t.id === selectedAudioTrackId) ?? null;
  const selectedAudioLabel = selectedAudioTrack ? `${selectedAudioTrack.title} - ${selectedAudioTrack.artist}` : "";
  const openAudioPicker = React.useCallback(() => {
    setShowAudioPanel(true);
  }, []);
  const cycleEntryTimer = React.useCallback(() => {
    setEntryTimerSec((current) => {
      const idx = ENTRY_TIMER_OPTIONS.indexOf(current);
      const nextIdx = idx < 0 ? 0 : (idx + 1) % ENTRY_TIMER_OPTIONS.length;
      return ENTRY_TIMER_OPTIONS[nextIdx];
    });
  }, []);

  const storyLeftRailPrimary = React.useMemo(
    () => [
      { key: "audio", icon: "musical-notes-outline" as const, label: "Audio", onPress: openAudioPicker },
      { key: "effects", icon: "sparkles-outline" as const, label: "Effects", onPress: () => setShowCreativeFilterPanel(true) },
      { key: "length", icon: "time-outline" as const, label: "Length", onPress: () => Alert.alert("Length", "Story length options coming soon.") },
      {
        key: "teleprompter",
        icon: "document-text-outline" as const,
        label: "Teleprompter",
        onPress: () => Alert.alert("Teleprompter", "Teleprompter coming soon.")
      },
      { key: "touchup", icon: "color-wand-outline" as const, label: "Touch up", onPress: () => setShowEditPanel(true) }
    ],
    [openAudioPicker]
  );

  const storyLeftRailModes = React.useMemo(
    () => [
      {
        key: "create" as const,
        label: "Create",
        aa: true,
        onPress: () => setEntryStoryTool((t) => (t === "create" ? "none" : "create"))
      },
      {
        key: "boomerang" as const,
        label: "Boomerang",
        icon: "infinite-outline" as const,
        onPress: () => setEntryStoryTool((t) => (t === "boomerang" ? "none" : "boomerang"))
      },
      {
        key: "layout" as const,
        label: "Layout",
        icon: "grid-outline" as const,
        onPress: () => setEntryStoryTool((t) => (t === "layout" ? "none" : "layout"))
      },
      {
        key: "handsfree" as const,
        label: "Hands Free",
        icon: "hand-left-outline" as const,
        onPress: () => setEntryStoryTool((t) => (t === "handsfree" ? "none" : "handsfree"))
      }
    ],
    []
  );

  const taggedSummary =
    taggedPeople.length === 0
      ? t("tagPeople")
      : taggedPeople.length === 1
        ? `${t("tagPeople")}: ${taggedPeople[0].name}`
        : `${t("tagPeople")}: ${taggedPeople[0].name} + ${taggedPeople.length - 1}`;
  const locationSummary = postLocation.trim()
    ? t("locationPrefix", { place: postLocation.trim() })
    : t("addLocation");
  const entryFacing = entryCameraFacing === ImagePicker.CameraType.front ? "front" : "back";
  const entryZoomLevel = entryZoomLabel === "2x" ? 2 : 1;

  React.useEffect(() => {
    if (entryFacing === "front" && entryFlashOn) {
      setEntryFlashOn(false);
    }
  }, [entryFacing, entryFlashOn]);

  React.useEffect(() => {
    if (entryType === "reel") {
      setEntryLeftRailExpanded(false);
    }
    if (entryType !== "story" && entryType !== "reel") {
      setEntryStoryTool("none");
      setEntryLeftRailExpanded(false);
    }
  }, [entryType]);

  const entryCameraActive =
    visible &&
    !createType &&
    !fullScreenCameraOpen &&
    !liveKitHostOpen &&
    captureEntryView === "camera";

  const { zoom: entryCameraZoom, zoomDisplay: entryZoomDisplay, pinchHandlers: entryPinchHandlers } =
    useCameraPinchZoom({
      zoomLevel: entryZoomLevel,
      enabled: entryCameraActive
    });

  // Hard-stop inline camera whenever create is not actively on the camera surface.
  React.useEffect(() => {
    if (entryCameraActive) return;
    if (!entryCameraRef.current?.isRecording()) return;
    void entryCameraRef.current.stopRecording().catch(() => {});
  }, [entryCameraActive]);

  const composeOptions: Array<{
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    displayText: string;
    onPress: () => void;
  }> = [
    {
      icon: "musical-notes-outline",
      label: t("addAudio"),
      displayText: selectedAudioTrack
        ? t("audioPrefix", { title: selectedAudioTrack.title })
        : t("addAudio"),
      onPress: openAudioPicker
    },
    {
      icon: "person-add-outline",
      label: t("tagPeople"),
      displayText: taggedSummary,
      onPress: () => {
        setTagSearchQuery("");
        setShowTagPeoplePanel(true);
      }
    },
    {
      icon: "location-outline",
      label: t("addLocation"),
      displayText: locationSummary,
      onPress: () => {
        setLocationDraft(postLocation);
        setShowLocationPanel(true);
      }
    },
    {
      icon: "people-outline",
      label: t("audience"),
      displayText: t("audience"),
      onPress: () => Alert.alert(t("audience"), t("audienceSoon"))
    }
  ];

  const filteredFollowable = followableUsers.filter((p) =>
    tagSearchQuery.trim()
      ? p.name.toLowerCase().includes(tagSearchQuery.trim().toLowerCase())
      : true
  );
  const isTagged = (id: number) => taggedPeople.some((p) => p.id === id);
  const toggleTagPerson = (p: TaggedPerson) =>
    setTaggedPeople((prev) => (prev.some((x) => x.id === p.id) ? prev.filter((x) => x.id !== p.id) : [...prev, p]));

  return (
    <>
    <Modal
      visible={visible}
      transparent={false}
      animationType={createType && createType !== "live" ? "fade" : "slide"}
      presentationStyle="fullScreen"
      onRequestClose={handleClose}
    >
      <View style={styles.createModalFill}>
      {visible && !createType ? (
        entryType === "post" && captureEntryView === "gallery" ? (
          <View style={[styles.igPostEntryRoot, { paddingTop: cameraTopPad, paddingBottom: cameraBottomPad }]}>
            <View style={styles.igPostEntryTop}>
              <Pressable style={styles.igPostEntryTopBtn} onPress={handleClose}>
                <Ionicons name="close" size={24} color="#fff" />
              </Pressable>
              <Text style={styles.igPostEntryTitle}>New Post</Text>
              <Pressable
                onPress={startPostFromEntry}
                disabled={!canProceedFromPostEntry}
                style={[styles.igPostEntryNextBtn, !canProceedFromPostEntry ? styles.igPostEntryNextBtnDisabled : null]}
              >
                <Ionicons name="arrow-forward" size={20} color="#111" />
              </Pressable>
            </View>

            <FlatList
              ref={postGalleryListRef}
              style={styles.igPostEntryGridList}
              data={postGridData}
              keyExtractor={(item) => ("isCamera" in item ? item.id : item.id)}
              numColumns={4}
              contentContainerStyle={styles.igPostEntryGrid}
              showsVerticalScrollIndicator={false}
              bounces
              ListHeaderComponent={
                <View>
                  <View style={styles.igPostEntryPreview}>
                    {selectedEntryAsset ? (
                      selectedEntryAsset.mediaType === "video" ? (
                        <AppVideo
                          style={styles.igPostEntryPreviewImage}
                          source={selectedEntryAsset.uri}
                          shouldPlay
                          isMuted
                          isLooping
                          contentFit={postPreviewResizeMode}
                        />
                      ) : (
                        <Image
                          source={{ uri: selectedEntryAsset.uri }}
                          style={styles.igPostEntryPreviewImage}
                          resizeMode={postPreviewResizeMode}
                        />
                      )
                    ) : (
                      <View style={styles.igPostEntryPreviewFallback}>
                        <Ionicons name="images-outline" size={34} color="#fff" />
                      </View>
                    )}
                    <View style={styles.igPostGridOverlay} pointerEvents="none">
                      <View style={styles.igPostGridLineH} />
                      <View style={[styles.igPostGridLineH, { top: "66.666%" }]} />
                      <View style={styles.igPostGridLineV} />
                      <View style={[styles.igPostGridLineV, { left: "66.666%" }]} />
                    </View>
                    <Pressable
                      style={styles.igPostPreviewFitBtn}
                      onPress={() => setPostPreviewResizeMode((m) => (m === "cover" ? "contain" : "cover"))}
                      hitSlop={8}
                    >
                      <Ionicons name="scan-outline" size={18} color="#fff" />
                    </Pressable>
                  </View>

                  <View style={styles.igPostEntryRecentsRow} collapsable={false}>
                    <Pressable
                      style={styles.igPostAlbumPicker}
                      onPress={() => setShowAlbumPicker(true)}
                      hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }}
                      accessibilityRole="button"
                      accessibilityLabel="Choose album"
                    >
                      <Text style={styles.igPostEntryRecentsText}>
                        {selectedAlbumTitle === "Recents" ? "Recent" : selectedAlbumTitle}
                      </Text>
                      <Ionicons name="chevron-down" size={16} color="#f8fafc" />
                    </Pressable>
                    <Pressable
                      style={[styles.igPostEntrySelectBtn, entryMultiSelect ? styles.igPostEntrySelectBtnOn : null]}
                      onPress={() => setEntryMultiSelect((v) => !v)}
                    >
                      <Ionicons name="copy-outline" size={14} color={entryMultiSelect ? "#C9FF35" : "#fff"} />
                      <Text style={[styles.igPostEntrySelectText, entryMultiSelect ? styles.igPostEntrySelectTextOn : null]}>
                        Select
                      </Text>
                    </Pressable>
                  </View>
                </View>
              }
              ListEmptyComponent={
                galleryLoading ? (
                  <View style={styles.igGalleryLoading}>
                    <ActivityIndicator size="small" color="#C9FF35" />
                    <Text style={styles.igGalleryLoadingText}>Loading media…</Text>
                  </View>
                ) : null
              }
              ListFooterComponent={
                galleryLoadingMore ? (
                  <View style={styles.igGalleryLoadingMore}>
                    <ActivityIndicator size="small" color="#C9FF35" />
                  </View>
                ) : null
              }
              {...galleryListProps}
              renderItem={({ item }) => {
                if ("isCamera" in item && item.isCamera) {
                  return (
                    <Pressable style={styles.igPostEntryCell} onPress={openPostInlineCamera}>
                      <View style={styles.igPostEntryCameraCell}>
                        <Ionicons name="camera" size={28} color="#fff" />
                      </View>
                    </Pressable>
                  );
                }
                const asset = item as GalleryGridAsset;
                return (
                  <Pressable style={styles.igPostEntryCell} onPress={() => onEntryPressAsset(asset)}>
                    <GalleryThumbnail uri={asset.uri} />
                    {asset.mediaType === "video" ? <GalleryVideoBadge duration={asset.duration} /> : null}
                    {entrySelectedIds.includes(asset.id) ? (
                      <View style={styles.igPostEntrySelectedBadge}>
                        <Text style={styles.igPostEntrySelectedText}>{entrySelectedIds.indexOf(asset.id) + 1}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              }}
            />

            <View style={styles.igPostEntryModes}>
              {createModes.map((m) => (
                <Pressable
                  key={m.key}
                  onPress={() => setEntryType(m.key)}
                  style={[styles.igPostEntryModeItem, entryType === m.key ? styles.igPostEntryModeItemOn : null]}
                >
                  <Text style={[styles.igPostEntryModeText, entryType === m.key ? styles.igPostEntryModeTextOn : null]}>
                    {m.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : captureEntryView === "gallery" ? (
          <View
            style={[
              styles.igCaptureGalleryRoot,
              { paddingTop: cameraTopPad, paddingBottom: cameraBottomPad }
            ]}
          >
            <View style={styles.igCaptureGalleryHeader}>
              <Pressable style={styles.igCamTopGhostBtn} onPress={() => setCaptureEntryView("camera")} hitSlop={10}>
                <Ionicons name="chevron-back" size={24} color="#fff" />
              </Pressable>
              <Pressable
                style={styles.igPostAlbumPicker}
                onPress={() => setShowAlbumPicker(true)}
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }}
                accessibilityRole="button"
                accessibilityLabel="Choose album"
              >
                <Text style={styles.igPostEntryRecentsText}>
                  {selectedAlbumTitle === "Recents" ? "Recent" : selectedAlbumTitle}
                </Text>
                <Ionicons name="chevron-down" size={16} color="#f8fafc" />
              </Pressable>
              <View style={styles.igCaptureHeaderSpacer} />
            </View>

            <FlatList
              style={styles.igPostEntryGridList}
              data={postGridData}
              keyExtractor={(item) => ("isCamera" in item ? item.id : item.id)}
              numColumns={4}
              contentContainerStyle={styles.igPostEntryGrid}
              ListEmptyComponent={
                galleryLoading ? (
                  <View style={styles.igGalleryLoading}>
                    <ActivityIndicator size="small" color="#C9FF35" />
                    <Text style={styles.igGalleryLoadingText}>Loading media…</Text>
                  </View>
                ) : null
              }
              ListFooterComponent={
                galleryLoadingMore ? (
                  <View style={styles.igGalleryLoadingMore}>
                    <ActivityIndicator size="small" color="#C9FF35" />
                  </View>
                ) : null
              }
              {...galleryListProps}
              renderItem={({ item }) => {
                if ("isCamera" in item && item.isCamera) {
                  return (
                    <Pressable style={styles.igPostEntryCell} onPress={() => setCaptureEntryView("camera")}>
                      <View style={styles.igPostEntryCameraCell}>
                        <Ionicons name="camera" size={28} color="#fff" />
                      </View>
                    </Pressable>
                  );
                }
                const asset = item as GalleryGridAsset;
                return (
                  <Pressable style={styles.igPostEntryCell} onPress={() => onCaptureGalleryAsset(asset)}>
                    <GalleryThumbnail uri={asset.uri} />
                    {asset.mediaType === "video" ? <GalleryVideoBadge duration={asset.duration} /> : null}
                  </Pressable>
                );
              }}
            />

            {errorText ? <Text style={styles.igCamErrorBanner}>{errorText}</Text> : null}

            <View style={styles.igCaptureGalleryModes}>
              {createModes.map((m) => (
                <Pressable
                  key={m.key}
                  style={[styles.igCamModeItem, entryType === m.key ? styles.igCamModeItemOn : null]}
                  onPress={() => setEntryType(m.key)}
                >
                  <Text style={[styles.igCamModeItemText, entryType === m.key ? styles.igCamModeItemTextOn : null]}>
                    {m.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          <View
            key={`live-cam-root-${liveCameraLayoutKey}`}
            style={[
              styles.igCaptureCameraRoot,
              Platform.OS === "web" ? styles.igCameraEntryRootWeb : styles.createModalFill
            ]}
          >
            <StoryCameraPreview
              ref={entryCameraRef}
              active={entryCameraActive}
              facing={entryFacing}
              flashOn={entryFlashOn}
              zoomLevel={entryZoomLevel}
              zoom={entryCameraZoom}
              enableInternalPinch={false}
              filterOverlayColor={filterTint(creativeFilter)}
              mode={entryType === "reel" || entryType === "live" ? "video" : entryType === "post" ? "picture" : "picture"}
              onRecordingChange={onEntryRecordingChange}
              onAutoRecordFinished={onInlineAutoRecordFinished}
            />

            <View
              style={[
                styles.igCaptureOverlay,
                { paddingTop: cameraTopPad }
              ]}
              pointerEvents="box-none"
            >
              <View style={styles.igCaptureTopRow} pointerEvents="box-none">
                <Pressable
                  style={styles.igCamTopSquareBtn}
                  onPress={() => {
                    clearEntryCountdown();
                    handleClose();
                  }}
                  hitSlop={10}
                >
                  <Ionicons name="close" size={22} color="#fff" />
                </Pressable>
                <View style={styles.igCamTopCenterGroup} pointerEvents="box-none">
                  <Pressable
                    style={[
                      styles.igCamTopSquareBtn,
                      entryFacing === "front" ? styles.igCamControlDisabled : null,
                      entryFlashOn && entryFacing === "back" ? styles.igCamTopSquareBtnOn : null
                    ]}
                    disabled={entryFacing === "front"}
                    onPress={() => {
                      if (entryFacing === "front") return;
                      setEntryFlashOn((v) => !v);
                    }}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={entryFlashOn ? "Turn torch off" : "Turn torch on"}
                    accessibilityState={{ checked: entryFlashOn, disabled: entryFacing === "front" }}
                  >
                    <Ionicons
                      name={entryFlashOn && entryFacing === "back" ? "flash" : "flash-outline"}
                      size={22}
                      color={entryFlashOn && entryFacing === "back" ? "#C9FF35" : "#fff"}
                    />
                  </Pressable>
                  <Pressable
                    style={styles.igCamTopSquareBtn}
                    onPress={() => setEntryZoomLabel((z) => (z === "1x" ? "2x" : "1x"))}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Zoom ${entryZoomLabel}`}
                  >
                    <Text style={styles.igCamZoomText}>{entryZoomLabel}</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.igCamTopSquareBtn, entryTimerSec > 0 ? styles.igCamTopSquareBtnOn : null]}
                    onPress={cycleEntryTimer}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={
                      entryTimerSec === 0
                        ? "Timer off"
                        : `Timer ${entryTimerSec} seconds`
                    }
                  >
                    {entryTimerSec > 0 ? (
                      <Text style={styles.igCamTimerSecText}>{entryTimerSec}</Text>
                    ) : (
                      <CreateCameraSvgIcon
                        module={CREATE_CAMERA_ASSETS.timer}
                        size={22}
                        fallbackName="timer-outline"
                      />
                    )}
                  </Pressable>
                </View>
                {/* Settings (opens side tools) — hidden for now
                <Pressable
                  style={styles.igCamTopSquareBtn}
                  onPress={() => setEntryLeftRailExpanded((v) => !v)}
                  hitSlop={8}
                >
                  <CreateCameraSvgIcon module={CREATE_CAMERA_ASSETS.settings} size={20} fallbackName="settings-outline" />
                </Pressable>
                */}
                <View style={styles.igCaptureHeaderSpacer} />
              </View>

              {(entryType === "story" || entryType === "reel") && !entryIsRecording ? (
                <Pressable
                  style={styles.igAddAudioPill}
                  onPress={openAudioPicker}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Add audio"
                >
                  <Text style={styles.igAddAudioText} numberOfLines={1}>
                    {selectedAudioTrack ? selectedAudioTrack.title : t("addAudio")}
                  </Text>
                  <CreateCameraSvgIcon module={CREATE_CAMERA_ASSETS.audio} size={16} fallbackName="musical-note" />
                </Pressable>
              ) : null}

              {entryCountdown != null ? (
                <View style={styles.igCamTimerCountdownOverlay} pointerEvents="none">
                  <Text style={styles.igCamTimerCountdownText}>{entryCountdown}</Text>
                </View>
              ) : null}

              {entryIsRecording && (entryType === "reel" || entryType === "live" || entryType === "post") ? (
                <View style={styles.reelCountdownBadge} pointerEvents="none">
                  <View style={styles.reelCountdownDot} />
                  <Text style={styles.reelCountdownText}>
                    {entryType === "live" ? `LIVE ${formatLiveElapsed(liveElapsedSeconds)}` : formatReelCountdown(entryRecordSecondsLeft)}
                  </Text>
                </View>
              ) : null}

              <View
                style={styles.igCamMiddleArea}
                pointerEvents={showAudioPanel || showAlbumPicker ? "none" : "auto"}
                collapsable={false}
                {...entryPinchHandlers}
              >
                {entryCameraZoom > 0.02 ? (
                  <View style={styles.igCamPinchZoomBadge} pointerEvents="none">
                    <Text style={styles.igCamPinchZoomBadgeText}>{entryZoomDisplay.toFixed(1)}x</Text>
                  </View>
                ) : null}
                {/* Side tools rail (Audio / Effects / Length / …) — hidden for now
                {(entryType === "story" || entryType === "reel") && !entryIsRecording ? (
                  <View style={styles.igCamLeftRail} pointerEvents="box-none">
                    {entryType === "story" && entryLeftRailExpanded
                      ? storyLeftRailModes.map((tool) => {
                          const active = entryStoryTool === tool.key;
                          return (
                            <Pressable key={tool.key} style={styles.igCamRailRow} onPress={tool.onPress} hitSlop={6}>
                              <View style={[styles.igCamRailIcon, active ? styles.igCamRailIconOn : null]}>
                                {tool.aa ? (
                                  <Text style={[styles.igCamRailAa, active ? styles.igCamRailAaOn : null]}>Aa</Text>
                                ) : (
                                  <Ionicons name={tool.icon!} size={16} color={active ? "#111" : "#C9FF35"} />
                                )}
                              </View>
                              <Text style={[styles.igCamRailLabel, active ? styles.igCamRailLabelOn : null]}>{tool.label}</Text>
                            </Pressable>
                          );
                        })
                      : storyLeftRailPrimary.map((tool) => (
                          <Pressable key={tool.key} style={styles.igCamRailRow} onPress={tool.onPress} hitSlop={6}>
                            <View style={styles.igCamRailIcon}>
                              <Ionicons name={tool.icon} size={18} color="#C9FF35" />
                            </View>
                            <Text style={styles.igCamRailLabel}>{tool.label}</Text>
                          </Pressable>
                        ))}
                  </View>
                ) : null}
                */}
                {entryType === "live" ? (
                  <Pressable
                    style={[styles.liveTitleFab, liveScheduleTopic.trim() ? styles.liveTitleFabWithText : null]}
                    onPress={() => {
                      setLiveTitleDraft(liveScheduleTopic);
                      setShowLiveTitleSheet(true);
                    }}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={liveScheduleTopic.trim() ? "Edit live title" : "Add live title"}
                  >
                    <Ionicons name="reorder-three-outline" size={22} color="#fff" />
                    {liveScheduleTopic.trim() ? (
                      <Text style={styles.liveTitleFabText} numberOfLines={2}>
                        {liveScheduleTopic}
                      </Text>
                    ) : null}
                  </Pressable>
                ) : null}
              </View>

              {errorText ? (
                <Text style={[styles.igCamErrorBanner, styles.igCaptureError]}>
                  {errorText}
                </Text>
              ) : null}

              <View
                style={[styles.igCamBottomChrome, { paddingBottom: cameraBottomPad }]}
                pointerEvents="box-none"
              >
              <View style={styles.igCamCaptureRow} pointerEvents="box-none">
                {entryType === "live" ? (
                  <>
                    <View style={styles.igCamCaptureSideSlot}>
                      <View style={styles.igCamLiveOnlyPill}>
                        <Ionicons name="videocam" size={16} color="#C9FF35" />
                        <Text style={styles.igCamLiveOnlyText}>Video only</Text>
                      </View>
                    </View>
                    <Pressable
                      style={[
                        styles.igCamCaptureOuter,
                        entryIsRecording ? styles.igCamCaptureOuterRecording : null,
                        !entryIsRecording ? styles.igCamLiveCaptureOuter : null
                      ]}
                      onPress={handleEntryShutterPress}
                      onLongPress={() => void handleEntryShutterLongPress()}
                      onPressOut={() => void handleEntryShutterRelease()}
                      delayLongPress={280}
                    >
                      {!entryIsRecording ? (
                        <Ionicons name="radio-outline" size={34} color="#fff" />
                      ) : (
                        <View style={[styles.igCamCaptureInner, styles.igCamCaptureInnerRecording]} />
                      )}
                    </Pressable>
                    <View style={styles.igCamCaptureSideSlot} />
                  </>
                ) : (
                  <View style={styles.igCamFilterCenterCluster} pointerEvents="box-none">
                    {!entryIsRecording ? (
                      <Text style={styles.igCamFilterActiveName} pointerEvents="none">
                        {filterOptions.find((f) => f.id === creativeFilter)?.label ?? "Normal"}
                      </Text>
                    ) : (
                      <View style={styles.igCamFilterActiveNameSpacer} />
                    )}

                    <View
                      style={styles.igCamFilterCarouselWrap}
                      onLayout={(e) => {
                        const w = e.nativeEvent.layout.width;
                        if (w > 0 && Math.abs(w - filterCarouselWidth) > 1) setFilterCarouselWidth(w);
                      }}
                    >
                      {filterCarouselWidth > 0 ? (
                        <FlatList
                          ref={filterListRef}
                          horizontal
                          data={filterOptions}
                          keyExtractor={(f) => f.id}
                          showsHorizontalScrollIndicator={false}
                          scrollEnabled={!entryIsRecording}
                          bounces={false}
                          overScrollMode="never"
                          decelerationRate="fast"
                          snapToInterval={FILTER_CAROUSEL_SLOT}
                          snapToAlignment="start"
                          disableIntervalMomentum
                          getItemLayout={(_, index) => ({
                            length: FILTER_CAROUSEL_SLOT,
                            offset: FILTER_CAROUSEL_SLOT * index,
                            index
                          })}
                          contentContainerStyle={{
                            paddingHorizontal: filterCarouselSidePad,
                            alignItems: "center"
                          }}
                          onScroll={(e) => {
                            const x = e.nativeEvent.contentOffset.x;
                            filterOffsetRef.current = x;
                            if (filterScrollSyncingRef.current) return;
                            commitFilterAtIndex(indexFromFilterOffset(x));
                          }}
                          onScrollEndDrag={(e) => {
                            if (Math.abs(e.nativeEvent.velocity?.x ?? 0) > 0.15) return;
                            snapFilterCarouselToNearest(e.nativeEvent.contentOffset.x, true);
                          }}
                          onMomentumScrollEnd={(e) =>
                            snapFilterCarouselToNearest(e.nativeEvent.contentOffset.x, true)
                          }
                          scrollEventThrottle={16}
                          renderItem={({ item: f, index: i }) => {
                            const isSelected = i === selectedFilterIndex;
                            return (
                              <Pressable
                                onPress={() => {
                                  if (isSelected) {
                                    handleEntryShutterPress();
                                    return;
                                  }
                                  scrollFilterCarouselToIndex(i, true);
                                }}
                                onLongPress={() => {
                                  if (isSelected) void handleEntryShutterLongPress();
                                }}
                                onPressOut={() => {
                                  if (isSelected) void handleEntryShutterRelease();
                                }}
                                delayLongPress={280}
                                style={styles.igCamFilterCarouselSlot}
                                accessibilityRole="button"
                                accessibilityState={{ selected: isSelected }}
                                accessibilityLabel={isSelected ? `${f.label}, shutter` : f.label}
                              >
                                {/* Selected thumb is hidden — shutter fill above shows it seated in the ring. */}
                                <View
                                  style={[
                                    styles.igCamBesideFilterThumb,
                                    {
                                      width: FILTER_NEIGHBOR_SIZE,
                                      height: FILTER_NEIGHBOR_SIZE,
                                      borderRadius: FILTER_NEIGHBOR_SIZE / 2,
                                      borderWidth: 1.5,
                                      borderColor: "rgba(255,255,255,0.28)",
                                      backgroundColor: filterSwatchColor(f.id),
                                      opacity: isSelected ? 0 : 1
                                    }
                                  ]}
                                />
                              </Pressable>
                            );
                          }}
                        />
                      ) : null}

                      {/* Fixed shutter: always centered; inner fill = active filter */}
                      <View
                        pointerEvents="none"
                        style={[
                          styles.igCamCaptureOuter,
                          styles.igCamFilterShutterOverlay,
                          filterCarouselWidth > 0
                            ? { left: (filterCarouselWidth - FILTER_SHUTTER_OUTER) / 2 }
                            : null,
                          entryIsRecording ? styles.igCamCaptureOuterRecording : null
                        ]}
                      >
                        {entryStoryTool === "create" && entryType === "story" && !entryIsRecording ? (
                          <Text style={styles.igCamShutterAa}>Aa</Text>
                        ) : entryStoryTool === "boomerang" && entryType === "story" && !entryIsRecording ? (
                          <Ionicons name="infinite" size={32} color="#C9FF35" />
                        ) : entryIsRecording ? (
                          <View style={[styles.igCamCaptureInner, styles.igCamCaptureInnerRecording]} />
                        ) : (
                          <View
                            style={[
                              styles.igCamCaptureInner,
                              { backgroundColor: filterSwatchColor(creativeFilter) }
                            ]}
                          />
                        )}
                      </View>
                    </View>
                  </View>
                )}
              </View>

              {entryType === "live" && !entryIsRecording ? (
                <Pressable
                  style={styles.liveBottomGoBtn}
                  onPress={() => {
                    setErrorText("");
                    setLiveMode((prev) => prev || "now");
                    setShowLiveTitleSheet(false);
                    setShowLiveSetupSheet(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Go Live"
                >
                  <Text style={styles.liveBottomGoBtnText}>Go Live</Text>
                </Pressable>
              ) : null}

              <View style={styles.igCamBottomNav} pointerEvents="box-none">
                {entryType === "live" || entryIsRecording ? (
                  <View style={styles.igCamBottomNavSideSpacer} />
                ) : (
                  <Pressable
                    style={styles.igCamGalleryThumb}
                    onPress={() => {
                      if (entryType === "post") setCaptureEntryView("gallery");
                      else void openEntryGallery();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Open gallery"
                    hitSlop={6}
                  >
                    {recentGridAssets[0] ? (
                      <Image
                        source={{ uri: recentGridAssets[0].uri }}
                        style={styles.igCamGalleryThumbImg}
                        resizeMode="cover"
                      />
                    ) : (
                      <Ionicons name="image-outline" size={18} color="#fff" />
                    )}
                  </Pressable>
                )}
                <View style={styles.igCamBottomModes} pointerEvents="box-none">
                  {createModes.map((m) => (
                    <Pressable
                      key={m.key}
                      style={[styles.igCamModeItem, entryType === m.key ? styles.igCamModeItemOn : null]}
                      onPress={() => setEntryType(m.key)}
                    >
                      <Text
                        style={[
                          styles.igCamModeItemText,
                          entryType === m.key ? styles.igCamModeItemTextOn : null,
                          m.key === "story" && entryType === m.key ? styles.igCamModeItemTextHero : null
                        ]}
                      >
                        {m.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Pressable
                  style={styles.igCamFlipBtn}
                  onPress={() =>
                    setEntryCameraFacing((f) =>
                      f === ImagePicker.CameraType.back ? ImagePicker.CameraType.front : ImagePicker.CameraType.back
                    )
                  }
                  hitSlop={8}
                >
                  <Ionicons name="camera-reverse-outline" size={28} color="#C9FF35" />
                </Pressable>
              </View>
              </View>
            </View>

              {showLiveTitleSheet ? (
                <Modal
                  visible
                  transparent
                  animationType="slide"
                  onRequestClose={() => {
                    Keyboard.dismiss();
                    setShowLiveTitleSheet(false);
                    InteractionManager.runAfterInteractions(() => bumpLiveCameraLayout());
                  }}
                >
                  <View style={styles.liveInlineSheetRoot} pointerEvents="box-none">
                    <Pressable
                      style={styles.liveInlineSheetBackdrop}
                      onPress={() => {
                        Keyboard.dismiss();
                        setShowLiveTitleSheet(false);
                        InteractionManager.runAfterInteractions(() => bumpLiveCameraLayout());
                      }}
                    />
                    <View style={[styles.liveTitleSheet, { paddingBottom: insets.bottom + 16 }]}>
                      <View style={styles.liveInlineSheetHandle} />
                      <View style={styles.liveTitleSheetRow}>
                        <UserAvatar
                          uri={user?.avatarUrl}
                          name={user?.fullName || "You"}
                          size={44}
                          borderRadius={22}
                          fallbackBackgroundColor="#3f3f46"
                          initialsColor="#fafafa"
                        />
                        <TextInput
                          value={liveTitleDraft}
                          onChangeText={setLiveTitleDraft}
                          style={styles.liveTitleSheetInput}
                          placeholder="Add a title..."
                          placeholderTextColor="rgba(255,255,255,0.45)"
                          maxLength={120}
                          autoFocus
                        />
                      </View>
                      <Text style={styles.liveTitleSheetHint}>
                        Your followers and anyone watching will see this title.
                      </Text>
                      <Pressable
                        style={[styles.liveTitleSheetBtn, !liveTitleDraft.trim() ? styles.liveTitleSheetBtnDisabled : null]}
                        disabled={!liveTitleDraft.trim()}
                        onPress={() => {
                          const nextTitle = liveTitleDraft.trim();
                          Keyboard.dismiss();
                          setLiveScheduleTopic(nextTitle);
                          setShowLiveTitleSheet(false);
                          InteractionManager.runAfterInteractions(() => bumpLiveCameraLayout());
                        }}
                      >
                        <Text style={styles.liveTitleSheetBtnText}>Add title</Text>
                      </Pressable>
                    </View>
                  </View>
                </Modal>
              ) : null}

              {showLiveSetupSheet ? (
                <Modal
                  visible
                  transparent
                  animationType="slide"
                  onRequestClose={() => {
                    if (!isSubmitting) {
                      Keyboard.dismiss();
                      setShowLiveSetupSheet(false);
                      InteractionManager.runAfterInteractions(() => bumpLiveCameraLayout());
                    }
                  }}
                >
                <View style={styles.liveInlineSheetRoot} pointerEvents="box-none">
                  <Pressable
                    style={styles.liveInlineSheetBackdrop}
                    onPress={() => {
                      if (!isSubmitting) {
                        Keyboard.dismiss();
                        setShowLiveSetupSheet(false);
                        InteractionManager.runAfterInteractions(() => bumpLiveCameraLayout());
                      }
                    }}
                  />
                  <View style={[styles.liveSetupSheet, { paddingBottom: Math.max(insets.bottom, 12) + 12 }]}>
                    <View style={styles.liveInlineSheetHandle} />
                    <Text style={styles.liveSetupSheetTitle}>Go live</Text>
                    {liveScheduleTopic.trim() ? (
                      <Text style={styles.liveSetupSheetTopic} numberOfLines={2}>
                        {liveScheduleTopic}
                      </Text>
                    ) : null}
                    <View style={styles.liveSetupActionRow}>
                      <Pressable
                        style={[styles.liveSetupActionBtn, liveMode === "now" ? styles.liveSetupActionBtnActive : null]}
                        onPress={() => {
                          setErrorText("");
                          setLiveMode("now");
                        }}
                        disabled={isSubmitting}
                      >
                        <Ionicons name="radio-outline" size={18} color={liveMode === "now" ? "#111" : "#C9FF35"} />
                        <Text style={[styles.liveSetupActionText, liveMode === "now" ? styles.liveSetupActionTextActive : null]}>
                          Start live now
                        </Text>
                      </Pressable>
                      <Pressable
                        style={[styles.liveSetupActionBtn, liveMode === "schedule" ? styles.liveSetupActionBtnActive : null]}
                        onPress={() => {
                          setErrorText("");
                          setLiveMode("schedule");
                          setLiveScheduleTopic((v) => v || liveTitleDraft.trim() || caption.trim());
                        }}
                        disabled={isSubmitting}
                      >
                        <Ionicons name="calendar-outline" size={18} color={liveMode === "schedule" ? "#111" : "#C9FF35"} />
                        <Text
                          style={[styles.liveSetupActionText, liveMode === "schedule" ? styles.liveSetupActionTextActive : null]}
                        >
                          Schedule live
                        </Text>
                      </Pressable>
                    </View>
                    {liveMode === "schedule" ? (
                      <View style={styles.liveScheduleFormDark}>
                        <TextInput
                          value={liveScheduleTopic}
                          onChangeText={setLiveScheduleTopic}
                          style={styles.liveScheduleInputDark}
                          placeholder="Live topic"
                          placeholderTextColor="rgba(255,255,255,0.45)"
                        />
                        <View style={styles.liveScheduleSplitRow}>
                          <Pressable
                            style={[styles.liveScheduleInputDark, styles.liveSchedulePickerInputDark]}
                            onPress={() => setShowLiveDatePicker(true)}
                          >
                            <Ionicons name="calendar-outline" size={16} color="#C9FF35" />
                            <Text
                              style={[
                                styles.liveSchedulePickerTextDark,
                                !liveScheduleDate ? styles.liveSchedulePickerPlaceholderDark : null
                              ]}
                            >
                              {liveScheduleDate || "Select date"}
                            </Text>
                          </Pressable>
                          <Pressable
                            style={[styles.liveScheduleInputDark, styles.liveSchedulePickerInputDark]}
                            onPress={() => setShowLiveTimePicker(true)}
                          >
                            <Ionicons name="time-outline" size={16} color="#C9FF35" />
                            <Text
                              style={[
                                styles.liveSchedulePickerTextDark,
                                !liveScheduleTime ? styles.liveSchedulePickerPlaceholderDark : null
                              ]}
                            >
                              {liveScheduleTime ? timeLabel(liveScheduleTime) : "Select time"}
                            </Text>
                          </Pressable>
                        </View>
                        <Text style={styles.liveScheduleHintDark}>
                          Followers get a schedule notification now and a reminder 10 minutes before.
                        </Text>
                      </View>
                    ) : (
                      <Text style={styles.liveScheduleHintDark}>Tap Go Live to start broadcasting and notify followers.</Text>
                    )}
                    {errorText ? <Text style={styles.liveSetupError}>{errorText}</Text> : null}
                    <View style={styles.liveSetupFooterRow}>
                      <Pressable
                        style={styles.liveSetupCancelBtn}
                        onPress={() => {
                          Keyboard.dismiss();
                          setShowLiveSetupSheet(false);
                          InteractionManager.runAfterInteractions(() => bumpLiveCameraLayout());
                        }}
                        disabled={isSubmitting}
                      >
                        <Text style={styles.liveSetupCancelText}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.liveSetupGoBtn, isSubmitting ? styles.liveSetupGoBtnDisabled : null]}
                        onPress={() => void submitLiveSetup()}
                        disabled={isSubmitting}
                      >
                        {isSubmitting ? (
                          <ActivityIndicator color="#111" size="small" />
                        ) : (
                          <Text style={styles.liveSetupGoText}>{liveMode === "schedule" ? "Schedule" : "Go Live"}</Text>
                        )}
                      </Pressable>
                    </View>
                  </View>
                </View>
                </Modal>
              ) : null}
          </View>
        )
      ) : (
      createType !== "live" ? (
      createType === "post" && createStep === "compose" ? (
          <View style={[styles.igPostComposeRoot, { paddingTop: cameraTopPad, paddingBottom: Platform.OS === "ios" ? Math.max(insets.bottom, 12) : 12 }]}>
            <View style={styles.igPostComposeTop}>
              <Pressable
                style={styles.igPostEntryTopBtn}
                onPress={() => {
                  setCreateType(null);
                  setCreateStep("preview");
                  setCaptureEntryView("gallery");
                }}
                hitSlop={10}
              >
                <Ionicons name="close" size={24} color="#fff" />
              </Pressable>
              <Text style={styles.igPostEntryTitle}>New Post</Text>
              <View style={styles.igPostEntryTopBtn} />
            </View>

            <ScrollView style={styles.igPostComposeScroll} showsVerticalScrollIndicator={false}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.igPostComposeThumbRow}
              >
                {pickedPostAssets.map((a, i) => (
                  <PostComposeThumbnail
                    key={`${i}-${a.uri}`}
                    uri={a.uri}
                    isVideo={!shouldUseImageUpload(a.uri, a)}
                  />
                ))}
              </ScrollView>

              <TextInput
                value={caption}
                onChangeText={setCaption}
                style={styles.igPostComposeCaption}
                placeholder={t("farmingCaptionPlaceholder")}
                placeholderTextColor="rgba(255,255,255,0.45)"
                multiline
              />

              <View style={styles.farmingPolicyCard}>
                <View style={styles.farmingPolicyHeader}>
                  <Ionicons name="leaf-outline" size={18} color="#C9FF35" />
                  <Text style={styles.farmingPolicyTitle}>{t("farmingPolicyTitle")}</Text>
                </View>
                <Text style={styles.farmingPolicyBody}>{t("farmingPolicyBody")}</Text>
                <Text style={styles.farmingTopicLabel}>{t("farmingTopicLabel")}</Text>
                <View style={styles.farmingTopicWrap}>
                  {FARMING_TOPICS.map((topic) => {
                    const selected = farmingTopicId === topic.id;
                    return (
                      <Pressable
                        key={topic.id}
                        style={[styles.farmingTopicChip, selected ? styles.farmingTopicChipOn : null]}
                        onPress={() => setFarmingTopicId(topic.id)}
                      >
                        <Text style={[styles.farmingTopicChipText, selected ? styles.farmingTopicChipTextOn : null]}>
                          {t(topic.labelKey)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Pressable
                  style={styles.farmingConfirmRow}
                  onPress={() => setFarmingConfirmed((v) => !v)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: farmingConfirmed }}
                >
                  <Ionicons
                    name={farmingConfirmed ? "checkbox" : "square-outline"}
                    size={22}
                    color={farmingConfirmed ? "#C9FF35" : "rgba(255,255,255,0.55)"}
                  />
                  <Text style={styles.farmingConfirmText}>{t("farmingConfirmLabel")}</Text>
                </Pressable>
              </View>

              <View style={styles.igPostComposeQuickRow}>
                <Pressable style={styles.igPostComposeQuickBtn} onPress={() => Alert.alert("Poll", "Polls coming soon.")}>
                  <Text style={styles.igPostComposeQuickText}>Poll</Text>
                </Pressable>
                <Pressable style={styles.igPostComposeQuickBtn} onPress={() => Alert.alert("Prompt", "Prompts coming soon.")}>
                  <Text style={styles.igPostComposeQuickText}>Prompt</Text>
                </Pressable>
              </View>

              <View style={styles.igPostComposeOptionsCard}>
                <Pressable style={styles.igPostComposeOptionHeader} onPress={() => setShowAudioPanel(true)}>
                  <View style={styles.igPostComposeOptionLeft}>
                    <Ionicons name="musical-notes-outline" size={22} color="#C9FF35" />
                    <Text style={styles.igPostComposeOptionLabel}>{t("addAudio")}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.45)" />
                </Pressable>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.igPostComposeChipsRow}>
                  {AUDIO_TRACKS.slice(0, 3).map((track) => (
                    <Pressable
                      key={track.id}
                      style={[styles.igPostComposeChip, selectedAudioTrackId === track.id ? styles.igPostComposeChipOn : null]}
                      onPress={() => setSelectedAudioTrackId(track.id)}
                    >
                      <Text style={styles.igPostComposeChipText} numberOfLines={1}>
                        {track.title} - {track.artist}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <Pressable
                  style={styles.igPostComposeOptionHeader}
                  onPress={() => {
                    setTagSearchQuery("");
                    setShowTagPeoplePanel(true);
                  }}
                >
                  <View style={styles.igPostComposeOptionLeft}>
                    <Ionicons name="person-circle-outline" size={22} color="#C9FF35" />
                    <Text style={styles.igPostComposeOptionLabel}>{t("tagPeople")}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.45)" />
                </Pressable>
                {taggedPeople.length > 0 ? (
                  <Text style={styles.igPostComposeSubMeta} numberOfLines={1}>
                    {taggedSummary}
                  </Text>
                ) : null}

                <Pressable
                  style={styles.igPostComposeOptionHeader}
                  onPress={() => {
                    setLocationDraft(postLocation);
                    setShowLocationPanel(true);
                  }}
                >
                  <View style={styles.igPostComposeOptionLeft}>
                    <Ionicons name="location-outline" size={22} color="#C9FF35" />
                    <Text style={styles.igPostComposeOptionLabel}>{t("addLocation")}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.45)" />
                </Pressable>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.igPostComposeChipsRow}>
                  {POST_LOCATION_SUGGESTIONS.map((place) => (
                    <Pressable
                      key={place}
                      style={[styles.igPostComposeChip, postLocation === place ? styles.igPostComposeChipOn : null]}
                      onPress={() => setPostLocation(place)}
                    >
                      <Text style={styles.igPostComposeChipText} numberOfLines={1}>
                        {place}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
                <Text style={styles.igPostComposeHelper}>Help People Nearby Discover Your Post</Text>
              </View>

              <View style={styles.igPostComposeSettingsCard}>
                <Pressable style={styles.igPostComposeSettingRow} onPress={() => Alert.alert(t("audience"), t("audienceSoon"))}>
                  <Text style={styles.igPostComposeSettingLabel}>{t("audience")}</Text>
                  <View style={styles.igPostComposeSettingRight}>
                    <Text style={styles.igPostComposeSettingValue}>Followers</Text>
                    <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.45)" />
                  </View>
                </Pressable>
                <Pressable style={styles.igPostComposeSettingRow} onPress={() => Alert.alert("Also share on", "Cross-posting coming soon.")}>
                  <Text style={styles.igPostComposeSettingLabel}>Also Share On...</Text>
                  <View style={styles.igPostComposeSettingRight}>
                    <Text style={styles.igPostComposeSettingValue}>Off</Text>
                    <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.45)" />
                  </View>
                </Pressable>
              </View>
            </ScrollView>

            {errorText ? <Text style={styles.igPostComposeError}>{errorText}</Text> : null}
            <Pressable
              style={[styles.igPostComposeContinueBtn, isSubmitting ? styles.igPostComposeContinueBtnDisabled : null]}
              onPress={() => void submitPostVideo()}
              disabled={isSubmitting || pickedPostAssets.length === 0}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#111" size="small" />
              ) : (
                <Text style={styles.igPostComposeContinueText}>Continue</Text>
              )}
            </Pressable>
          </View>
      ) : (
      <View style={[styles.igFullScreen, { paddingTop: cameraTopPad }]}>
        {createStep === "preview" ? (
          <>
            {createType === "story" ? (
              <>
                <View style={styles.igStoryPreviewTopBar}>
                  <Pressable onPress={() => setCreateType(null)} hitSlop={10} style={styles.igCamTopSquareBtn}>
                    <Ionicons name="close" size={24} color="#fff" />
                  </Pressable>
                  <Pressable style={styles.igAddAudioPill} onPress={openAudioPicker}>
                    <Text style={styles.igAddAudioText} numberOfLines={1}>
                      {selectedAudioTrack ? selectedAudioTrack.title : t("addAudio")}
                    </Text>
                    <CreateCameraSvgIcon module={STORY_PREVIEW_ASSETS.audio} size={16} fallbackName="musical-note" />
                  </Pressable>
                  <View style={styles.igCaptureHeaderSpacer} />
                </View>
              </>
            ) : (
              <View style={styles.igPreviewTopBar}>
                <Pressable onPress={() => setCreateType(null)} hitSlop={10}>
                  <Ionicons name="arrow-back" size={24} color="#fff" />
                </Pressable>
                <Text style={styles.igPreviewTitle}>{previewTitle}</Text>
                <Pressable
                  onPress={() => void proceedToCompose()}
                  disabled={!canProceedFromPreview || isSubmitting}
                >
                  <Text style={[styles.igPreviewAction, !canProceedFromPreview ? styles.igPreviewActionDisabled : null]}>
                    {t("nextBtn")}
                  </Text>
                </Pressable>
              </View>
            )}
            <View style={styles.igMediaPreviewWrap}>
              {createType === "story" && createStep === "preview" ? (
                <View style={styles.igStoryPreviewRightTools} pointerEvents="box-none">
                  <Pressable onPress={() => openCreativePanel("text")} hitSlop={8} style={styles.igStoryPreviewToolBtn}>
                    <CreateCameraSvgIcon module={STORY_PREVIEW_ASSETS.letters} size={22} fallbackName="text-outline" />
                  </Pressable>
                  <Pressable onPress={() => setShowStickerPanel(true)} hitSlop={8} style={styles.igStoryPreviewToolBtn}>
                    <CreateCameraSvgIcon module={STORY_PREVIEW_ASSETS.sticker} size={24} fallbackName="happy-outline" />
                  </Pressable>
                  <Pressable onPress={openAudioPicker} hitSlop={8} style={styles.igStoryPreviewToolBtn}>
                    <CreateCameraSvgIcon module={STORY_PREVIEW_ASSETS.audio} size={22} fallbackName="musical-notes-outline" />
                  </Pressable>
                  <Pressable onPress={() => openCreativePanel("filter")} hitSlop={8} style={styles.igStoryPreviewToolBtn}>
                    <CreateCameraSvgIcon module={STORY_PREVIEW_ASSETS.effects} size={22} fallbackName="sparkles-outline" />
                  </Pressable>
                </View>
              ) : null}
              {createType === "story" ? (
                selectedUri ? (
                  isSelectedVideo ? (
                    <MediaWithCreative
                      uri={selectedUri}
                      isVideo
                      filter={creativeFilter}
                      overlayText={creativeText}
                      font={creativeFont}
                      textColor={creativeTextColor}
                      textBackground={creativeTextBackground}
                      musicLabel={selectedAudioLabel}
                      drag={storyDrag}
                    />
                  ) : (
                    <MediaWithCreative
                      ref={previewCaptureRef}
                      uri={selectedUri}
                      isVideo={false}
                      filter={creativeFilter}
                      overlayText={creativeText}
                      font={creativeFont}
                      textColor={creativeTextColor}
                      textBackground={creativeTextBackground}
                      musicLabel={selectedAudioLabel}
                      drag={storyDrag}
                    />
                  )
                ) : (
                  <View style={styles.igEmptyPreview}>
                    <Ionicons name="image-outline" size={42} color="rgba(255,255,255,0.7)" />
                    <Text style={styles.igEmptyPreviewText}>Select media from camera or gallery</Text>
                  </View>
                )
              ) : pickedPostAssets.length > 1 ? (
                <FlatList
                  data={pickedPostAssets}
                  keyExtractor={(a, i) => `${i}-${a.uri}`}
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  style={[styles.igPreviewCarousel, { width: previewWidth }]}
                  snapToInterval={previewWidth}
                  decelerationRate="fast"
                  renderItem={({ item }) => (
                    <View style={[styles.igPreviewCarouselPage, { width: previewWidth }]}>
                      <MediaWithCreative
                        uri={item.uri}
                        isVideo={!shouldUseImageUpload(item.uri, item)}
                        filter={creativeFilter}
                        overlayText={creativeText}
                        font={creativeFont}
                        textColor={creativeTextColor}
                        textBackground={creativeTextBackground}
                        musicLabel={selectedAudioLabel}
                      />
                    </View>
                  )}
                />
              ) : pickedPostAssets.length === 1 ? (
                isSelectedVideo ? (
                    <MediaWithCreative
                      uri={selectedUri}
                      isVideo
                      filter={creativeFilter}
                      overlayText={creativeText}
                      font={creativeFont}
                      textColor={creativeTextColor}
                      textBackground={creativeTextBackground}
                      musicLabel={selectedAudioLabel}
                      stickerLayer={storyDrag}
                    />
                  ) : (
                    <MediaWithCreative
                      ref={previewCaptureRef}
                      uri={selectedUri}
                      isVideo={false}
                      filter={creativeFilter}
                      overlayText={creativeText}
                      font={creativeFont}
                      textColor={creativeTextColor}
                      textBackground={creativeTextBackground}
                      musicLabel={selectedAudioLabel}
                      stickerLayer={storyDrag}
                    />
                  )
              ) : (
                <View style={styles.igEmptyPreview}>
                  <Ionicons name="image-outline" size={42} color="rgba(255,255,255,0.7)" />
                  <Text style={styles.igEmptyPreviewText}>Select media from camera or gallery</Text>
                </View>
              )}
            </View>
            {selectedSticker ? (
              <StickerSizeBar
                emoji={selectedSticker.emoji}
                scale={selectedSticker.scale}
                onChange={(scale) =>
                  setStoryStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, scale } : s)))
                }
                onDone={() => setSelectedStickerId(null)}
              />
            ) : null}
            {createType === "story" ? (
              <View style={styles.igStoryShareRow}>
                <Pressable
                  style={styles.igStorySharePill}
                  onPress={() => void submitPostVideo()}
                  disabled={!canProceedFromPreview || isSubmitting}
                >
                  <Text style={styles.igStorySharePillText}>Your Story</Text>
                </Pressable>
                <Pressable
                  style={styles.igStorySharePill}
                  onPress={() => Alert.alert("Close Friends", "Close friends sharing coming soon.")}
                  disabled={isSubmitting}
                >
                  <Text style={styles.igStorySharePillText}>Close Friends</Text>
                </Pressable>
                <Pressable
                  style={[styles.igStorySendBtn, (!canProceedFromPreview || isSubmitting) ? styles.igStorySendBtnDisabled : null]}
                  onPress={() => void submitPostVideo()}
                  disabled={!canProceedFromPreview || isSubmitting}
                >
                  {isSubmitting ? (
                    <ActivityIndicator color="#111" size="small" />
                  ) : (
                    <Ionicons name="send" size={22} color="#111" />
                  )}
                </Pressable>
              </View>
            ) : null}
            {createType === "post" || createType === "reel" ? (
              <>
                <View style={styles.igPostToolsRow}>
                  {[
                    { id: "audio", label: "Audio", icon: "musical-note-outline" as const, onPress: openAudioPicker },
                    {
                      id: "text",
                      label: "Text",
                      icon: "text-outline" as const,
                      onPress: () => openCreativePanel("text")
                    },
                    {
                      id: "overlay",
                      label: "Overlay",
                      icon: "images-outline" as const,
                      onPress: () => openCreativePanel("overlay")
                    },
                    {
                      id: "filter",
                      label: "Filter",
                      icon: "color-filter-outline" as const,
                      onPress: () => openCreativePanel("filter")
                    },
                    {
                      id: "edit",
                      label: "Edit",
                      icon: "options-outline" as const,
                      onPress: () => setShowEditPanel(true)
                    }
                  ].map((tool) => (
                    <Pressable key={tool.id} style={styles.igPostToolPill} onPress={tool.onPress}>
                      <Ionicons name={tool.icon} size={16} color="#f5f7fa" />
                      <Text style={styles.igPostToolText}>{tool.label}</Text>
                    </Pressable>
                  ))}
                </View>
                {createType === "post" ? (
                  <View style={styles.igPostNextRow}>
                    <Pressable
                      onPress={() => {
                        void proceedToCompose();
                      }}
                      disabled={!canProceedFromPreview || isSubmitting}
                      style={[styles.igPostNextBtn, !canProceedFromPreview ? styles.igPostNextBtnDisabled : null]}
                    >
                      <Text style={styles.igPostNextText}>Continue</Text>
                      <Ionicons name="arrow-forward" size={16} color="#111" />
                    </Pressable>
                  </View>
                ) : null}
              </>
            ) : null}
            {errorText ? <Text style={styles.igErrorText}>{errorText}</Text> : null}
          </>
        ) : (
          <>
            <View style={styles.igComposeTopBar}>
              <Pressable
                onPress={() => {
                  setComposedImageUri(null);
                  setCreateStep("preview");
                }}
                hitSlop={10}
              >
                <Ionicons name="arrow-back" size={24} color="#C9FF35" />
              </Pressable>
              <Text style={styles.igComposeTitle}>New {createType === "reel" ? "Reel" : "Post"}</Text>
              <Pressable onPress={submitPostVideo} disabled={isSubmitting}>
                {isSubmitting ? <ActivityIndicator size="small" color="#C9FF35" /> : <Text style={styles.igComposeShare}>Share</Text>}
              </Pressable>
            </View>
            {pickedPostAssets.length > 1 ? (
              <View style={styles.igComposeBody}>
                <Text style={styles.igComposeSectionLabel}>Photos</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.igComposeThumbStripInner}>
                  {pickedPostAssets.map((a, i) => (
                    <Image key={`${i}-${a.uri}`} style={styles.igComposeThumbSmall} source={{ uri: a.uri }} resizeMode="cover" />
                  ))}
                </ScrollView>
                <Text style={styles.igComposeSectionLabel}>Caption</Text>
                <TextInput
                  value={caption}
                  onChangeText={setCaption}
                  style={styles.igComposeCaptionInputFull}
                  placeholder={t("farmingCaptionPlaceholder")}
                  multiline
                  placeholderTextColor="#7f8b88"
                />
                {(createType === "post" || createType === "reel") ? (
                  <View style={styles.farmingPolicyCard}>
                    <View style={styles.farmingPolicyHeader}>
                      <Ionicons name="leaf-outline" size={18} color="#C9FF35" />
                      <Text style={styles.farmingPolicyTitle}>{t("farmingPolicyTitle")}</Text>
                    </View>
                    <Text style={styles.farmingPolicyBody}>{t("farmingPolicyBody")}</Text>
                    <Text style={styles.farmingTopicLabel}>{t("farmingTopicLabel")}</Text>
                    <View style={styles.farmingTopicWrap}>
                      {FARMING_TOPICS.map((topic) => {
                        const selected = farmingTopicId === topic.id;
                        return (
                          <Pressable
                            key={topic.id}
                            style={[styles.farmingTopicChip, selected ? styles.farmingTopicChipOn : null]}
                            onPress={() => setFarmingTopicId(topic.id)}
                          >
                            <Text style={[styles.farmingTopicChipText, selected ? styles.farmingTopicChipTextOn : null]}>
                              {t(topic.labelKey)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Pressable
                      style={styles.farmingConfirmRow}
                      onPress={() => setFarmingConfirmed((v) => !v)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: farmingConfirmed }}
                    >
                      <Ionicons
                        name={farmingConfirmed ? "checkbox" : "square-outline"}
                        size={22}
                        color={farmingConfirmed ? "#C9FF35" : "rgba(255,255,255,0.55)"}
                      />
                      <Text style={styles.farmingConfirmText}>{t("farmingConfirmLabel")}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {createType === "post" || createType === "reel" ? (
                  <View style={styles.igComposeOptions}>
                    {composeOptions.map(({ icon, label, onPress, displayText }) => (
                      <Pressable key={label} style={styles.igComposeOptionRow} onPress={onPress}>
                        <View style={styles.igComposeOptionLeft}>
                          <Ionicons name={icon as any} size={18} color="#C9FF35" />
                          <Text style={styles.igComposeOptionText} numberOfLines={1}>
                            {displayText}
                          </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={17} color="#97a0a8" />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : (
              <View style={styles.igComposeMediaRow}>
                <View style={styles.igComposeCaptionRow}>
                  {selectedUri ? (
                    isSelectedVideo ? (
                      <AppVideo style={styles.igComposeThumb} source={selectedUri} shouldPlay={false} contentFit="cover" />
                    ) : (
                      <Image style={styles.igComposeThumb} source={{ uri: selectedUri }} resizeMode="cover" />
                    )
                  ) : null}
                  <TextInput
                    value={caption}
                    onChangeText={setCaption}
                    style={styles.igComposeCaptionInput}
                    placeholder={t("farmingCaptionPlaceholder")}
                    multiline
                    placeholderTextColor="#7f8b88"
                  />
                </View>
                {(createType === "post" || createType === "reel") ? (
                  <View style={styles.farmingPolicyCard}>
                    <View style={styles.farmingPolicyHeader}>
                      <Ionicons name="leaf-outline" size={18} color="#C9FF35" />
                      <Text style={styles.farmingPolicyTitle}>{t("farmingPolicyTitle")}</Text>
                    </View>
                    <Text style={styles.farmingPolicyBody}>{t("farmingPolicyBody")}</Text>
                    <Text style={styles.farmingTopicLabel}>{t("farmingTopicLabel")}</Text>
                    <View style={styles.farmingTopicWrap}>
                      {FARMING_TOPICS.map((topic) => {
                        const selected = farmingTopicId === topic.id;
                        return (
                          <Pressable
                            key={topic.id}
                            style={[styles.farmingTopicChip, selected ? styles.farmingTopicChipOn : null]}
                            onPress={() => setFarmingTopicId(topic.id)}
                          >
                            <Text style={[styles.farmingTopicChipText, selected ? styles.farmingTopicChipTextOn : null]}>
                              {t(topic.labelKey)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Pressable
                      style={styles.farmingConfirmRow}
                      onPress={() => setFarmingConfirmed((v) => !v)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: farmingConfirmed }}
                    >
                      <Ionicons
                        name={farmingConfirmed ? "checkbox" : "square-outline"}
                        size={22}
                        color={farmingConfirmed ? "#C9FF35" : "rgba(255,255,255,0.55)"}
                      />
                      <Text style={styles.farmingConfirmText}>{t("farmingConfirmLabel")}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {createType === "post" || createType === "reel" ? (
                  <View style={styles.igComposeOptionsInline}>
                    {composeOptions.map(({ icon, label, onPress, displayText }) => (
                      <Pressable key={label} style={styles.igComposeOptionRow} onPress={onPress}>
                        <View style={styles.igComposeOptionLeft}>
                          <Ionicons name={icon as any} size={18} color="#C9FF35" />
                          <Text style={styles.igComposeOptionText} numberOfLines={1}>
                            {displayText}
                          </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={17} color="#97a0a8" />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            )}
            {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}
          </>
        )}
      </View>
      )
      ) : (
      <Pressable style={styles.modalBackdrop} onPress={handleClose}>
        <Pressable
          style={styles.modalCard}
          onStartShouldSetResponder={() => true}
          // Prevent backdrop-close when user taps inside the sheet (especially TextInput on web).
          onPress={(e) => {
            e.stopPropagation?.();
          }}
        >
          <>
              <Text style={styles.modalTitle}>Create Live</Text>
              <Text style={styles.helperText}>Choose how you want to go live.</Text>
              <View style={styles.storyActionRow}>
                <Pressable
                  style={[styles.storyActionBtn, liveMode === "now" ? styles.storyActionBtnActive : null]}
                  onPress={() => {
                    setErrorText("");
                    setLiveMode("now");
                  }}
                  disabled={isSubmitting}
                >
                  <Text style={styles.storyActionText}>Start live now</Text>
                </Pressable>
                <Pressable
                  style={[styles.storyActionBtn, liveMode === "schedule" ? styles.storyActionBtnActive : null]}
                  onPress={() => {
                    setErrorText("");
                    setLiveMode("schedule");
                    setLiveScheduleTopic((v) => v || caption.trim());
                  }}
                  disabled={isSubmitting}
                >
                  <Text style={styles.storyActionText}>Schedule live</Text>
                </Pressable>
              </View>
              {liveMode === "schedule" ? (
                <View style={styles.liveScheduleForm}>
                  <TextInput
                    value={liveScheduleTopic}
                    onChangeText={setLiveScheduleTopic}
                    style={styles.liveScheduleInput}
                    placeholder="Live topic"
                    placeholderTextColor="#7f8b88"
                  />
                  <View style={styles.liveScheduleSplitRow}>
                    <Pressable
                      style={[styles.liveScheduleInput, styles.liveSchedulePickerInput]}
                      onPress={() => setShowLiveDatePicker(true)}
                    >
                      <Ionicons name="calendar-outline" size={16} color="#4d5f5a" />
                      <Text style={[styles.liveSchedulePickerText, !liveScheduleDate ? styles.liveSchedulePickerPlaceholder : null]}>
                        {liveScheduleDate || "Select date"}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[styles.liveScheduleInput, styles.liveSchedulePickerInput]}
                      onPress={() => setShowLiveTimePicker(true)}
                    >
                      <Ionicons name="time-outline" size={16} color="#4d5f5a" />
                      <Text style={[styles.liveSchedulePickerText, !liveScheduleTime ? styles.liveSchedulePickerPlaceholder : null]}>
                        {liveScheduleTime ? timeLabel(liveScheduleTime) : "Select time"}
                      </Text>
                    </Pressable>
                  </View>
                  <Text style={styles.liveScheduleHint}>Followers get a schedule notification now and a reminder 10 minutes before.</Text>
                </View>
              ) : liveMode === "now" ? (
                <Text style={styles.liveScheduleHint}>Tap Continue to go live now and notify followers.</Text>
              ) : null}
              {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}
              <View style={styles.actionsRow}>
                <Pressable style={styles.secondaryBtn} onPress={() => setCreateType(null)} disabled={isSubmitting}>
                  <Text style={styles.secondaryBtnText}>Back</Text>
                </Pressable>
                <Pressable style={styles.primaryBtn} onPress={submitPostVideo} disabled={isSubmitting}>
                  {isSubmitting ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>{liveMode === "schedule" ? "Schedule" : "Continue"}</Text>
                  )}
                </Pressable>
              </View>
          </>
        </Pressable>
      </Pressable>
      )
      )}

      {showAlbumPicker ? (
        <View style={styles.albumPickerOverlayRoot} pointerEvents="box-none">
          <Pressable
            style={styles.albumPickerBackdrop}
            onPress={() => setShowAlbumPicker(false)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss albums"
          />
          <View style={styles.albumPickerSheet} accessibilityViewIsModal>
            <Text style={styles.albumPickerTitle}>Albums</Text>
            <ScrollView style={styles.albumPickerList} bounces={false}>
              {galleryAlbums.map((album) => {
                const selected = (selectedAlbumId ?? recentsAlbumId()) === album.id;
                return (
                  <Pressable
                    key={album.id || "recents"}
                    style={[styles.albumPickerRow, selected ? styles.albumPickerRowOn : null]}
                    onPress={() => {
                      setSelectedAlbumId(album.id === recentsAlbumId() ? null : album.id);
                      setShowAlbumPicker(false);
                    }}
                  >
                    <Text style={[styles.albumPickerRowText, selected ? styles.albumPickerRowTextOn : null]}>
                      {album.title}
                    </Text>
                    {album.assetCount > 0 ? (
                      <Text style={styles.albumPickerRowCount}>{album.assetCount}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      ) : null}

      {showAudioPanel ? (
        <View style={styles.audioPanelOverlayRoot} pointerEvents="auto">
          <Pressable
            style={styles.audioPanelBackdrop}
            onPress={() => {
              Keyboard.dismiss();
              setShowAudioPanel(false);
              void stopAudioPreview();
            }}
            accessibilityRole="button"
            accessibilityLabel="Dismiss audio picker"
          />
          <Pressable
            style={[styles.creativePanelCard, styles.audioPanelCard]}
            onPress={(e) => e.stopPropagation?.()}
          >
            <Text style={styles.creativePanelTitle}>Add audio</Text>
            <Text style={styles.creativePanelHint}>Select a music track for your story or reel.</Text>
            <TextInput
              value={audioQuery}
              onChangeText={setAudioQuery}
              style={styles.audioSearchInput}
              placeholder="Search any song..."
              placeholderTextColor="#8b9793"
              autoCapitalize="none"
              autoCorrect={false}
            />
            {audioSearchLoading ? (
              <View style={styles.audioSearchStateRow}>
                <ActivityIndicator size="small" color="#C9FF35" />
                <Text style={styles.audioSearchStateText}>Searching songs...</Text>
              </View>
            ) : null}
            {audioSearchError ? <Text style={styles.audioSearchErrorText}>{audioSearchError}</Text> : null}
            <ScrollView
              style={styles.audioTrackList}
              keyboardShouldPersistTaps="always"
              nestedScrollEnabled
            >
              {audioTracksToShow.map((track) => {
                const selected = selectedAudioTrackId === track.id;
                const playing = audioPreviewTrackId === track.id;
                return (
                  <Pressable
                    key={track.id}
                    style={[styles.audioTrackRow, selected ? styles.audioTrackRowSelected : null]}
                    onPress={() => setSelectedAudioTrackId(track.id)}
                  >
                    <View style={styles.audioTrackMeta}>
                      <Text style={styles.audioTrackTitle}>{track.title}</Text>
                      <Text style={styles.audioTrackArtist}>{track.artist}</Text>
                    </View>
                    <Pressable
                      style={styles.audioTrackPlayBtn}
                      hitSlop={8}
                      onPress={() => {
                        setSelectedAudioTrackId(track.id);
                        void previewAudioTrack(track);
                      }}
                    >
                      <Ionicons name={playing ? "pause" : "play"} size={16} color="#111" />
                    </Pressable>
                  </Pressable>
                );
              })}
              {!audioSearchLoading && audioQuery.trim().length >= 2 && !audioTracksToShow.length ? (
                <Text style={styles.audioSearchStateText}>No playable preview found for this search.</Text>
              ) : null}
            </ScrollView>
            <View style={styles.audioActionsRow} pointerEvents="auto">
              <Pressable
                style={styles.secondaryBtn}
                hitSlop={8}
                onPress={removeSelectedAudio}
                accessibilityRole="button"
                accessibilityLabel="Remove audio"
              >
                <Text style={styles.secondaryBtnText}>Remove</Text>
              </Pressable>
              <Pressable
                style={styles.audioDoneBtn}
                hitSlop={8}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowAudioPanel(false);
                  void stopAudioPreview();
                }}
                accessibilityRole="button"
                accessibilityLabel="Done"
              >
                <Text style={styles.primaryBtnText}>Done</Text>
              </Pressable>
            </View>
          </Pressable>
        </View>
      ) : null}
      </View>
    </Modal>

    <Modal visible={liveKitHostOpen} animationType="slide" presentationStyle="fullScreen" onRequestClose={handleClose}>
      <Suspense
        fallback={
          <View style={{ flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" }}>
            <ActivityIndicator color={APP_LIME} size="large" />
          </View>
        }
      >
        <LiveKitRoomView
          visible={liveKitHostOpen}
          roomName={liveKitHostRoomName}
          isHost
          postId={liveKitHostPostId ?? undefined}
          sharePost={liveKitHostSharePost}
          title={liveKitHostTitle || "Live stream"}
          initialCameraFacing={liveHostCameraFacing}
          onLiveEnded={handleHostLiveSessionEnded}
          onClose={handleClose}
        />
      </Suspense>
    </Modal>

    <Modal visible={showLiveDatePicker} transparent animationType="fade" onRequestClose={() => setShowLiveDatePicker(false)}>
      <Pressable style={styles.livePickerBackdrop} onPress={() => setShowLiveDatePicker(false)}>
        <Pressable style={styles.livePickerCard} onPress={(e) => e.stopPropagation?.()}>
          <View style={styles.livePickerHeader}>
            <Text style={styles.livePickerTitle}>Select date</Text>
            <Pressable onPress={() => setShowLiveDatePicker(false)} hitSlop={10}>
              <Ionicons name="close" size={20} color="#1b2422" />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.livePickerList}>
            {liveDateOptions.map((option) => (
              <Pressable
                key={option.value}
                style={[styles.livePickerOption, liveScheduleDate === option.value ? styles.livePickerOptionActive : null]}
                onPress={() => {
                  setLiveScheduleDate(option.value);
                  setShowLiveDatePicker(false);
                }}
              >
                <Text style={styles.livePickerOptionTitle}>{option.label}</Text>
                <Text style={styles.livePickerOptionSub}>{option.value}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>

    <Modal visible={showLiveTimePicker} transparent animationType="fade" onRequestClose={() => setShowLiveTimePicker(false)}>
      <Pressable style={styles.livePickerBackdrop} onPress={() => setShowLiveTimePicker(false)}>
        <Pressable style={styles.livePickerCard} onPress={(e) => e.stopPropagation?.()}>
          <View style={styles.livePickerHeader}>
            <Text style={styles.livePickerTitle}>Select time</Text>
            <Pressable onPress={() => setShowLiveTimePicker(false)} hitSlop={10}>
              <Ionicons name="close" size={20} color="#1b2422" />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.livePickerGrid}>
            {liveTimeOptions.map((option) => (
              <Pressable
                key={option.value}
                style={[styles.liveTimeOption, liveScheduleTime === option.value ? styles.livePickerOptionActive : null]}
                onPress={() => {
                  setLiveScheduleTime(option.value);
                  setShowLiveTimePicker(false);
                }}
              >
                <Text style={styles.livePickerOptionTitle}>{option.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>

    <Modal visible={showCreativeTextPanel} transparent animationType="fade" onRequestClose={() => setShowCreativeTextPanel(false)}>
      <Pressable style={styles.creativePanelBackdrop} onPress={() => setShowCreativeTextPanel(false)}>
        <Pressable style={styles.creativePanelCard} onPress={(e) => e.stopPropagation?.()}>
          <View style={styles.creativePanelTopRow}>
            <Text style={styles.creativePanelTitle}>Edit text</Text>
            <Pressable style={styles.creativePanelDoneGhost} onPress={() => setShowCreativeTextPanel(false)}>
              <Text style={styles.creativePanelDoneGhostText}>Done</Text>
            </Pressable>
          </View>
          <View style={styles.creativeLivePreviewBox}>
            <Text style={[styles.creativeLivePreviewText, creativeFontStyle(creativeFont, creativeTextColor, creativeTextBackground)]}>
              {creativeText.trim() || "Type text"}
            </Text>
          </View>
          <TextInput
            value={creativeText}
            onChangeText={setCreativeText}
            placeholder="Type something…"
            placeholderTextColor="#9aa8a4"
            style={styles.creativePanelInput}
            multiline
            maxLength={220}
          />
          <Text style={styles.creativePanelSub}>Font</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.fontChipsRow}>
            {(
              [
                ["classic", "Classic"],
                ["modern", "Modern"],
                ["strong", "Strong"],
                ["neon", "Neon"]
              ] as const
            ).map(([id, label]) => (
              <Pressable
                key={id}
                style={[styles.fontChip, creativeFont === id ? styles.fontChipOn : null]}
                onPress={() => setCreativeFont(id)}
              >
                <Text style={creativeFont === id ? styles.fontChipTextOn : styles.fontChipText}>{label}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Text style={styles.creativePanelSub}>Color</Text>
          <View style={styles.textColorRow}>
            {TEXT_COLOR_OPTIONS.map((c) => (
              <Pressable
                key={c.id}
                style={[styles.textColorDot, { backgroundColor: c.hex }, creativeTextColor === c.id ? styles.textColorDotActive : null]}
                onPress={() => setCreativeTextColor(c.id)}
              />
            ))}
            <Pressable
              style={[styles.textBackgroundToggle, creativeTextBackground ? styles.textBackgroundToggleActive : null]}
              onPress={() => setCreativeTextBackground((v) => !v)}
            >
              <Text style={[styles.textBackgroundToggleText, creativeTextBackground ? styles.textBackgroundToggleActiveText : null]}>A</Text>
            </Pressable>
          </View>
          <Pressable style={styles.creativePanelDone} onPress={() => setShowCreativeTextPanel(false)}>
            <Text style={styles.creativePanelDoneText}>Apply</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>

    <Modal visible={showCreativeFilterPanel} transparent animationType="fade" onRequestClose={() => setShowCreativeFilterPanel(false)}>
      <Pressable style={styles.creativePanelBackdrop} onPress={() => setShowCreativeFilterPanel(false)}>
        <Pressable style={styles.creativePanelCard} onPress={(e) => e.stopPropagation?.()}>
          <Text style={styles.creativePanelTitle}>Filters</Text>
          <View style={styles.filterGrid}>
            {filterOptions.map((f) => (
              <Pressable
                key={f.id}
                style={[styles.filterChip, creativeFilter === f.id ? styles.filterChipOn : null]}
                onPress={() => setCreativeFilter(f.id)}
              >
                <View
                  style={[
                    styles.filterSwatch,
                    f.id === "none" ? styles.filterSwatchNone : { backgroundColor: filterTint(f.id) ?? "transparent" }
                  ]}
                />
                <Text style={styles.filterChipLabel}>{f.label}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable style={styles.creativePanelDone} onPress={() => setShowCreativeFilterPanel(false)}>
            <Text style={styles.creativePanelDoneText}>Done</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>

    <AppEmojiPicker
      open={showStickerPanel}
      allowMultiple
      onClose={() => setShowStickerPanel(false)}
      onSelect={(emoji) => {
        const asSticker = createType === "story" || ((createType === "post" || createType === "reel") && pickedPostAssets.length <= 1);
        if (asSticker) {
          if (storyStickers.length >= 20) return;
          const id = `${Date.now()}-${storyStickers.length}`;
          setStoryStickers((prev) => [
            ...prev,
            { id, emoji, x: 0.5, y: 0.35 + (prev.length % 5) * 0.06, scale: 1 }
          ]);
          setSelectedStickerId(id);
          return;
        }
        setCreativeText((t) => (t ? `${t} ${emoji}` : emoji));
      }}
    />

    <Modal visible={showEditPanel} transparent animationType="fade" onRequestClose={() => setShowEditPanel(false)}>
      <Pressable style={styles.creativePanelBackdrop} onPress={() => setShowEditPanel(false)}>
        <Pressable style={styles.editPanelCard} onPress={(e) => e.stopPropagation?.()}>
          <View style={styles.editPanelHandle} />
          <Text style={styles.editPanelTitle}>Edit</Text>
          <Pressable
            style={styles.editPanelRow}
            onPress={() => {
              openCreativePanel("text");
            }}
          >
            <View style={styles.editPanelRowLeft}>
              <Ionicons name="text-outline" size={18} color="#111" />
              <Text style={styles.editPanelRowText}>Text</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#7f8b88" />
          </Pressable>
          <Pressable
            style={styles.editPanelRow}
            onPress={() => {
              openCreativePanel("filter");
            }}
          >
            <View style={styles.editPanelRowLeft}>
              <Ionicons name="color-filter-outline" size={18} color="#111" />
              <Text style={styles.editPanelRowText}>Filter</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#7f8b88" />
          </Pressable>
          <Pressable
            style={styles.editPanelRow}
            onPress={() => {
              openCreativePanel("overlay");
            }}
          >
            <View style={styles.editPanelRowLeft}>
              <Ionicons name="images-outline" size={18} color="#111" />
              <Text style={styles.editPanelRowText}>Overlay</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#7f8b88" />
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>

    <Modal visible={showLocationPanel} transparent animationType="fade" onRequestClose={() => setShowLocationPanel(false)}>
      <Pressable style={styles.creativePanelBackdrop} onPress={() => setShowLocationPanel(false)}>
        <Pressable style={styles.creativePanelCard} onPress={(e) => e.stopPropagation?.()}>
          <Text style={styles.creativePanelTitle}>Add location</Text>
          <Text style={styles.creativePanelHint}>Where was this taken?</Text>
          <TextInput
            value={locationDraft}
            onChangeText={setLocationDraft}
            placeholder="e.g. Krishna, Andhra Pradesh"
            placeholderTextColor="#8b9793"
            style={styles.creativePanelInput}
            autoFocus
            maxLength={120}
          />
          <View style={styles.audioActionsRow}>
            <Pressable
              style={styles.secondaryBtn}
              onPress={() => {
                setLocationDraft("");
                setPostLocation("");
                setShowLocationPanel(false);
              }}
            >
              <Text style={styles.secondaryBtnText}>Remove</Text>
            </Pressable>
            <Pressable
              style={styles.audioDoneBtn}
              onPress={() => {
                setPostLocation(locationDraft.trim());
                setShowLocationPanel(false);
              }}
            >
              <Text style={styles.primaryBtnText}>Save</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>

    <Modal visible={showTagPeoplePanel} transparent animationType="fade" onRequestClose={() => setShowTagPeoplePanel(false)}>
      <Pressable style={styles.creativePanelBackdrop} onPress={() => setShowTagPeoplePanel(false)}>
        <Pressable style={styles.creativePanelCard} onPress={(e) => e.stopPropagation?.()}>
          <Text style={styles.creativePanelTitle}>Tag people</Text>
          <Text style={styles.creativePanelHint}>Select friends to tag in this post.</Text>
          <TextInput
            value={tagSearchQuery}
            onChangeText={setTagSearchQuery}
            placeholder="Search by name…"
            placeholderTextColor="#8b9793"
            style={styles.audioSearchInput}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {followableLoading ? (
            <View style={styles.audioSearchStateRow}>
              <ActivityIndicator size="small" color="#C9FF35" />
              <Text style={styles.audioSearchStateText}>Loading people…</Text>
            </View>
          ) : null}
          {!followableLoading && filteredFollowable.length === 0 ? (
            <Text style={styles.audioSearchStateText}>
              {followableUsers.length === 0
                ? "Follow some users first to tag them in posts."
                : "No people match your search."}
            </Text>
          ) : null}
          <ScrollView style={styles.tagPeopleList} contentContainerStyle={{ gap: 8 }}>
            {filteredFollowable.map((person) => {
              const selected = isTagged(person.id);
              return (
                <Pressable
                  key={person.id}
                  style={[styles.audioTrackRow, selected ? styles.audioTrackRowSelected : null]}
                  onPress={() => toggleTagPerson(person)}
                >
                  <View style={styles.audioTrackMeta}>
                    <Text style={styles.audioTrackTitle}>{person.name}</Text>
                    <Text style={styles.audioTrackArtist}>Tap to {selected ? "untag" : "tag"}</Text>
                  </View>
                  <View
                    style={[
                      styles.audioTrackPlayBtn,
                      { backgroundColor: selected ? "#C9FF35" : "#C9FF35" }
                    ]}
                  >
                    <Ionicons name={selected ? "checkmark" : "add"} size={16} color={selected ? "#fff" : "#111"} />
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={styles.audioActionsRow}>
            <Pressable style={styles.secondaryBtn} onPress={() => setTaggedPeople([])}>
              <Text style={styles.secondaryBtnText}>Clear</Text>
            </Pressable>
            <Pressable style={styles.audioDoneBtn} onPress={() => setShowTagPeoplePanel(false)}>
              <Text style={styles.primaryBtnText}>Done</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>

    {Platform.OS === "web" ? (
      <WebCameraCapture
        visible={fullScreenCameraOpen}
        onClose={() => setFullScreenCameraOpen(false)}
        onCapture={(asset) => {
          setFullScreenCameraOpen(false);
          if (entryType === "live") {
            void publishLiveRecording(asset);
            return;
          }
          applyPickedMediaToFlow([asset]);
        }}
        initialFacing={entryCameraFacing === ImagePicker.CameraType.front ? "front" : "back"}
        allowVideo={entryType !== "post"}
        mode={entryType === "live" ? "video" : "any"}
        autoStartVideo={entryType === "live"}
      />
    ) : fullScreenCameraOpen ? (
      <InAppCameraCapture
        visible
        onClose={() => setFullScreenCameraOpen(false)}
        onUnavailable={() => {
          setErrorText("Live camera is not available. Check camera permission in settings.");
        }}
        onCapture={(asset) => {
          setFullScreenCameraOpen(false);
          if (entryType === "live") {
            void publishLiveRecording(asset);
            return;
          }
          applyPickedMediaToFlow([asset]);
        }}
        initialFacing={entryCameraFacing === ImagePicker.CameraType.front ? "front" : "back"}
        mode={cameraCaptureMode()}
        maxVideoDurationSec={entryType === "live" ? 180 : entryType === "reel" ? REEL_MAX_RECORD_SECONDS : 90}
      />
    ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  creativeMusicPill: {
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "rgba(0,0,0,0.5)"
  },
  creativeMusicPillText: { color: "#fff", fontSize: 12, fontWeight: "700", textAlign: "center" },
  igPostEntryRoot: {
    flex: 1,
    backgroundColor: "#262626"
  },
  igPostEntryTop: {
    height: 48,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  igPostEntryTopBtn: { width: 40, alignItems: "center", justifyContent: "center" },
  igPostEntryTitle: { color: "#f8fafc", fontWeight: "900", fontSize: 15 },
  igPostEntryNextBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#C9FF35",
    alignItems: "center",
    justifyContent: "center"
  },
  igPostEntryNextBtnDisabled: { opacity: 0.45 },
  igPostPreviewFitBtn: {
    position: "absolute",
    left: 10,
    bottom: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2
  },
  igPostEntryPreview: {
    width: "100%",
    aspectRatio: 1,
    backgroundColor: "#383838",
    position: "relative",
    overflow: "hidden"
  },
  igPostEntryPreviewImage: { width: "100%", height: "100%" },
  igPostEntryPreviewFallback: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8 },
  igPostEntryPreviewHint: { color: "rgba(255,255,255,0.75)", fontSize: 13, fontWeight: "600" },
  igPostGridOverlay: { ...StyleSheet.absoluteFillObject },
  igPostGridLineH: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "33.333%",
    height: 1,
    backgroundColor: "rgba(255,255,255,0.25)"
  },
  igPostGridLineV: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: "33.333%",
    width: 1,
    backgroundColor: "rgba(255,255,255,0.25)"
  },
  igPostEntryRecentsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  igPostAlbumPicker: { flexDirection: "row", alignItems: "center", gap: 4 },
  igPostEntryRecentsText: { color: "#f8fafc", fontSize: 14, fontWeight: "900" },
  igPostEntryCameraCell: {
    flex: 1,
    backgroundColor: "#262626",
    alignItems: "center",
    justifyContent: "center"
  },
  albumPickerOverlayRoot: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 300,
    elevation: 300,
    justifyContent: "center",
    paddingHorizontal: 24
  },
  audioPanelOverlayRoot: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 320,
    elevation: 320,
    justifyContent: "flex-end",
    padding: 16
  },
  audioPanelBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.55)"
  },
  audioPanelCard: {
    zIndex: 1,
    elevation: 1,
    maxHeight: "78%"
  },
  albumPickerBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.65)"
  },
  albumPickerSheet: {
    backgroundColor: "#1a1f24",
    borderRadius: 16,
    maxHeight: "70%",
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#303842",
    zIndex: 1,
    elevation: 1
  },
  albumPickerTitle: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "900",
    paddingHorizontal: 16,
    paddingBottom: 10
  },
  albumPickerList: { maxHeight: 360 },
  albumPickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#303842"
  },
  albumPickerRowOn: { backgroundColor: "rgba(201,255,53,0.12)" },
  albumPickerRowText: { color: "#e8edf2", fontSize: 15, fontWeight: "700", flex: 1 },
  albumPickerRowTextOn: { color: "#C9FF35" },
  albumPickerRowCount: { color: "#8b98a8", fontSize: 13, fontWeight: "600" },
  storyGalleryStrip: { marginTop: 8, maxHeight: 72 },
  storyGalleryStripContent: { paddingHorizontal: 10, gap: 8, alignItems: "center" },
  storyGalleryAllBtn: {
    width: 56,
    height: 56,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "#C9FF35",
    backgroundColor: "#262626",
    alignItems: "center",
    justifyContent: "center"
  },
  storyGalleryThumb: {
    width: 56,
    height: 56,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "#262626"
  },
  storyGalleryThumbImg: { width: "100%", height: "100%" },
  storyGalleryVideoBadge: {
    position: "absolute",
    right: 4,
    bottom: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center"
  },
  igPostVideoDurationBadge: {
    position: "absolute",
    right: 4,
    bottom: 4,
    minWidth: 28,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 4,
    backgroundColor: "rgba(0,0,0,0.7)",
    alignItems: "center",
    justifyContent: "center"
  },
  igPostVideoDurationText: { color: "#fff", fontSize: 10, fontWeight: "700" },
  igPostEntrySelectBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#262626",
    borderWidth: 1,
    borderColor: "#303842"
  },
  igPostEntrySelectBtnOn: { backgroundColor: "rgba(201,255,53,0.16)", borderColor: "#C9FF35" },
  igPostEntrySelectText: { color: "#f8fafc", fontWeight: "700", fontSize: 12 },
  igPostEntrySelectTextOn: { color: "#C9FF35" },
  /** FlatList must grow so mode tabs stay pinned under empty gallery space. */
  igPostEntryGridList: { flex: 1 },
  igPostEntryGrid: { flexGrow: 1, paddingBottom: 8 },
  igGalleryLoading: {
    flex: 1,
    minHeight: 180,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 24
  },
  igGalleryLoadingText: { color: "#94a3b8", fontSize: 13, fontWeight: "600" },
  igGalleryLoadingMore: {
    width: "100%",
    paddingVertical: 16,
    alignItems: "center",
    justifyContent: "center"
  },
  igPostEntryCell: {
    width: "25%",
    aspectRatio: 1,
    borderWidth: 0.5,
    borderColor: "#252a31",
    position: "relative"
  },
  igPostEntryCellImage: { width: "100%", height: "100%" },
  igPostEntryCameraBadge: {
    position: "absolute",
    left: 8,
    bottom: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)"
  },
  igPostEntrySelectedBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#C9FF35",
    alignItems: "center",
    justifyContent: "center"
  },
  igPostEntrySelectedText: { color: "#111", fontSize: 12, fontWeight: "900" },
  igPostEntryModes: {
    flexGrow: 0,
    flexShrink: 0,
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    borderTopWidth: 1,
    borderTopColor: "#303842"
  },
  igPostEntryModeItem: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "transparent"
  },
  igPostEntryModeItemOn: {
    borderColor: "#C9FF35",
    backgroundColor: "rgba(201,255,53,0.08)"
  },
  igPostEntryModeText: { color: "rgba(255,255,255,0.55)", fontWeight: "800", fontSize: 11, letterSpacing: 0.8 },
  igPostEntryModeTextOn: { color: "#C9FF35" },
  igPostComposeRoot: {
    flex: 1,
    backgroundColor: "#262626"
  },
  igPostComposeTop: {
    height: 48,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  igPostComposeScroll: {
    flex: 1,
    paddingHorizontal: 16
  },
  igPostComposeThumbRow: {
    flexDirection: "row",
    gap: 10,
    paddingVertical: 14,
    paddingRight: 8
  },
  igPostComposeThumb: {
    width: 88,
    height: 88,
    borderRadius: 12,
    backgroundColor: "#383838",
    overflow: "hidden"
  },
  igPostComposeThumbImage: {
    width: "100%",
    height: "100%"
  },
  igPostComposeThumbFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#383838"
  },
  igPostComposeThumbPlay: {
    position: "absolute",
    right: 6,
    bottom: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.65)",
    alignItems: "center",
    justifyContent: "center"
  },
  igPostComposeCaption: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
    minHeight: 56,
    textAlignVertical: "top",
    paddingVertical: 4,
    marginBottom: 4
  },
  farmingPolicyCard: {
    marginTop: 8,
    marginBottom: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.28)",
    backgroundColor: "rgba(201,255,53,0.08)",
    padding: 12
  },
  farmingPolicyCardLight: {
    marginTop: 10,
    marginBottom: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(95,122,26,0.25)",
    backgroundColor: "rgba(201,255,53,0.12)",
    padding: 12
  },
  farmingPolicyHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 6
  },
  farmingPolicyTitle: { color: "#C9FF35", fontWeight: "900", fontSize: 13 },
  farmingPolicyTitleDark: { color: "#2f3a12", fontWeight: "900", fontSize: 13 },
  farmingPolicyBody: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "600",
    marginBottom: 10
  },
  farmingPolicyBodyDark: {
    color: "#3d4630",
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "600",
    marginBottom: 10
  },
  farmingTopicLabel: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
    letterSpacing: 0.2
  },
  farmingTopicLabelDark: {
    color: "#5f6b52",
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
    letterSpacing: 0.2
  },
  farmingTopicWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 10 },
  farmingTopicChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "rgba(0,0,0,0.18)"
  },
  farmingTopicChipLight: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(47,58,18,0.2)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "rgba(255,255,255,0.55)"
  },
  farmingTopicChipOn: {
    borderColor: "#C9FF35",
    backgroundColor: "#C9FF35"
  },
  farmingTopicChipText: { color: "rgba(255,255,255,0.85)", fontSize: 12, fontWeight: "700" },
  farmingTopicChipTextDark: { color: "#2f3a12", fontSize: 12, fontWeight: "700" },
  farmingTopicChipTextOn: { color: "#262626", fontWeight: "900" },
  farmingConfirmRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  farmingConfirmText: {
    flex: 1,
    color: "rgba(255,255,255,0.88)",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  },
  farmingConfirmTextDark: {
    flex: 1,
    color: "#2f3a12",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  },
  igPostComposeQuickRow: {
    flexDirection: "row",
    gap: 16,
    marginBottom: 14
  },
  igPostComposeQuickBtn: {
    paddingVertical: 4
  },
  igPostComposeQuickText: {
    color: "rgba(255,255,255,0.7)",
    fontWeight: "700",
    fontSize: 14
  },
  igPostComposeOptionsCard: {
    borderTopWidth: 1,
    borderTopColor: "#383838",
    paddingTop: 4
  },
  igPostComposeOptionHeader: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  igPostComposeOptionRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: "#383838"
  },
  igPostComposeOptionLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1
  },
  igPostComposeOptionLabel: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15
  },
  igPostComposeSubMeta: {
    color: "#C9FF35",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 4,
    paddingLeft: 34
  },
  igPostComposeChipsRow: {
    flexDirection: "row",
    gap: 8,
    paddingBottom: 8,
    paddingLeft: 34
  },
  igPostComposeChip: {
    maxWidth: 220,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: "#383838"
  },
  igPostComposeChipOn: {
    backgroundColor: "rgba(201,255,53,0.14)",
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.45)"
  },
  igPostComposeChipText: {
    color: "#C9FF35",
    fontSize: 12,
    fontWeight: "700"
  },
  igPostComposeHelper: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 4,
    paddingLeft: 2
  },
  igPostComposeSettingsCard: {
    borderTopWidth: 1,
    borderTopColor: "#383838",
    marginTop: 10
  },
  igPostComposeSettingRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  igPostComposeSettingLabel: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15
  },
  igPostComposeSettingRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  igPostComposeSettingValue: {
    color: "rgba(255,255,255,0.55)",
    fontWeight: "600",
    fontSize: 14
  },
  igPostComposeError: {
    color: "#fecaca",
    textAlign: "center",
    marginHorizontal: 16,
    marginBottom: 8,
    fontWeight: "600"
  },
  igPostComposeContinueBtn: {
    marginHorizontal: 16,
    marginTop: 8,
    backgroundColor: "#C9FF35",
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 17
  },
  igPostComposeContinueBtnDisabled: {
    opacity: 0.5
  },
  igPostComposeContinueText: {
    color: "#111",
    fontWeight: "900",
    fontSize: 16,
    letterSpacing: 0.3
  },
  createModalFill: {
    flex: 1,
    width: "100%",
    height: "100%",
    backgroundColor: "#000"
  },
  igCaptureCameraRoot: {
    flex: 1,
    width: "100%",
    height: "100%",
    backgroundColor: "#000"
  },
  igCaptureOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 5,
    elevation: 5
  },
  igCamBottomChrome: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 4,
    paddingTop: 8,
    zIndex: 40,
    elevation: 40
  },
  igCaptureTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    marginBottom: 4
  },
  igCaptureTopRightTools: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  igCaptureHeaderSpacer: { width: 40, height: 40 },
  igCamZoomPill: {
    minWidth: 40,
    height: 40,
    paddingHorizontal: 10,
    borderRadius: 20,
    backgroundColor: "#000",
    alignItems: "center",
    justifyContent: "center"
  },
  igCaptureError: { marginHorizontal: 16, marginBottom: 8 },
  igCaptureLiveFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1a1a1a",
    gap: 12
  },
  igCaptureLiveText: { color: "#e8e8e8", fontSize: 16, fontWeight: "700" },
  igCaptureGalleryRoot: {
    flex: 1,
    backgroundColor: "#0d0f12"
  },
  igCaptureGalleryHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingBottom: 10
  },
  /** Bottom mode strip for gallery (POST/STORY/REEL/LIVE) — pinned under flex list. */
  igCaptureGalleryModes: {
    flexGrow: 0,
    flexShrink: 0,
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.12)"
  },
  igCameraEntryRoot: {
    flex: 1,
    backgroundColor: "#1f1f1f",
    paddingHorizontal: 8
  },
  igCameraEntryRootWeb: {
    minHeight: "100vh" as unknown as number,
    width: "100%"
  },
  igCamTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    marginBottom: 8
  },
  igCamTopGhostBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(0,0,0,0.28)",
    alignItems: "center",
    justifyContent: "center"
  },
  igCamTopSquareBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: "rgba(38,38,38,0.92)",
    alignItems: "center",
    justifyContent: "center"
  },
  igCamTopSquareBtnOn: {
    backgroundColor: "rgba(201,255,53,0.14)"
  },
  igCamTopCenterGroup: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 8
  },
  igCamTopTitle: { color: "#f8fafc", fontSize: 16, fontWeight: "800" },
  igCamTopShare: { color: "#C9FF35", fontSize: 14, fontWeight: "900" },
  igCamTopCenter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginBottom: 10
  },
  igCamRoundControl: {
    minWidth: 40,
    height: 40,
    paddingHorizontal: 10,
    borderRadius: 20,
    backgroundColor: "#262626",
    borderWidth: 1,
    borderColor: "#303842",
    alignItems: "center",
    justifyContent: "center"
  },
  igCamControlDisabled: {
    opacity: 0.35
  },
  igCamZoomText: {
    color: "#C9FF35",
    fontWeight: "800",
    fontSize: 13
  },
  igCamTimerSecText: {
    color: "#C9FF35",
    fontWeight: "900",
    fontSize: 14
  },
  igCamTimerCountdownOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 30,
    elevation: 30
  },
  igCamTimerCountdownText: {
    color: "#fff",
    fontSize: 120,
    fontWeight: "200",
    textShadowColor: "rgba(0,0,0,0.45)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 12
  },
  igAddAudioPill: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "rgba(38,38,38,0.92)",
    minWidth: 168,
    marginBottom: 6,
    zIndex: 40,
    elevation: 40
  },
  igAddAudioText: {
    color: "#C9FF35",
    fontWeight: "800",
    fontSize: 14,
    flexShrink: 1
  },
  igCamBody: {
    flex: 1,
    flexDirection: "row",
    marginTop: 2,
    minHeight: 280
  },
  igCamMiddleArea: {
    ...StyleSheet.absoluteFillObject,
    // Leave room for top chrome + Add audio pill so pinch layer does not steal taps
    top: 118,
    bottom: 210
  },
  igCamPinchZoomBadge: {
    position: "absolute",
    alignSelf: "center",
    top: "42%",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 5
  },
  igCamPinchZoomBadgeText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "800",
    backgroundColor: "rgba(0,0,0,0.45)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: "hidden"
  },
  igCamLeftRail: {
    position: "absolute",
    left: 6,
    top: 0,
    bottom: 0,
    width: 132,
    justifyContent: "center",
    gap: 16,
    zIndex: 2
  },
  igCamRailRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  igCamRailIcon: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: "rgba(0,0,0,0.38)",
    alignItems: "center",
    justifyContent: "center"
  },
  igCamRailIconOn: {
    backgroundColor: "#C9FF35"
  },
  igCamRailLabel: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 11,
    fontWeight: "800",
    textShadowColor: "rgba(0,0,0,0.35)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
    flex: 1
  },
  igCamRailLabelOn: {
    color: "#C9FF35"
  },
  igCamRailAa: { color: "#C9FF35", fontSize: 14, fontWeight: "900" },
  igCamRailAaOn: { color: "#111" },
  igCamViewfinder: {
    flex: 1,
    marginLeft: -4,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#232323",
    borderWidth: 1,
    borderColor: "#2f2f2f"
  },
  igCamViewfinderMedia: {
    width: "100%",
    height: "100%"
  },
  igCamViewfinderFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#2e2e2e",
    gap: 8
  },
  igCamViewfinderHint: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 11,
    fontWeight: "600"
  },
  igCamViewfinderShade: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.2)"
  },
  igCamGuideFrame: {
    ...StyleSheet.absoluteFillObject,
    margin: 22,
    borderRadius: 12
  },
  igCamGuideCornerTL: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 18,
    height: 18,
    borderTopWidth: 2,
    borderLeftWidth: 2,
    borderColor: "rgba(201,255,53,0.95)"
  },
  igCamGuideCornerTR: {
    position: "absolute",
    top: 0,
    right: 0,
    width: 18,
    height: 18,
    borderTopWidth: 2,
    borderRightWidth: 2,
    borderColor: "rgba(201,255,53,0.95)"
  },
  igCamGuideCornerBL: {
    position: "absolute",
    bottom: 0,
    left: 0,
    width: 18,
    height: 18,
    borderBottomWidth: 2,
    borderLeftWidth: 2,
    borderColor: "rgba(201,255,53,0.95)"
  },
  igCamGuideCornerBR: {
    position: "absolute",
    bottom: 0,
    right: 0,
    width: 18,
    height: 18,
    borderBottomWidth: 2,
    borderRightWidth: 2,
    borderColor: "rgba(201,255,53,0.95)"
  },
  igCamErrorBanner: {
    color: "#7f1d1d",
    backgroundColor: "#262626",
    textAlign: "center",
    fontWeight: "700",
    paddingVertical: 6,
    marginHorizontal: 12,
    marginTop: 6,
    borderRadius: 8,
    overflow: "hidden"
  },
  igCamCaptureRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
    marginBottom: 6,
    paddingHorizontal: 6,
    minHeight: 100,
    position: "relative"
  },
  igCamCaptureSideSlot: {
    width: 88,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 52
  },
  igCamSideIconBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center"
  },
  igCamGalleryThumbSpacer: {
    width: 44,
    height: 44
  },
  igCamGalleryThumb: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.35)",
    backgroundColor: "rgba(40,40,40,0.92)",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden"
  },
  igCamGalleryThumbImg: { width: "100%", height: "100%" },
  igCamLiveOnlyPill: {
    width: 88,
    height: 52,
    borderRadius: 26,
    backgroundColor: "rgba(0,0,0,0.5)",
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.45)",
    alignItems: "center",
    justifyContent: "center",
    gap: 3
  },
  igCamLiveOnlyText: { color: "#C9FF35", fontSize: 11, fontWeight: "800" },
  igCamLiveCaptureOuter: {
    backgroundColor: "rgba(255,255,255,0.12)",
    borderColor: "#fff"
  },
  liveTitleFab: {
    position: "absolute",
    left: 14,
    top: "38%",
    maxWidth: 148,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(0,0,0,0.42)",
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)"
  },
  liveTitleFabWithText: {
    maxWidth: 168,
    paddingRight: 12
  },
  liveTitleFabText: { color: "#fff", fontSize: 12, fontWeight: "700", flexShrink: 1 },
  liveBottomGoBtn: {
    alignSelf: "center",
    minWidth: 160,
    marginTop: 4,
    marginBottom: 8,
    backgroundColor: "#C9FF35",
    borderRadius: 22,
    paddingHorizontal: 28,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  liveBottomGoBtnText: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "900",
    letterSpacing: 0.2
  },
  liveInlineSheetRoot: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "transparent"
  },
  liveInlineSheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.45)"
  },
  liveInlineSheetHandle: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.35)",
    marginBottom: 12
  },
  liveTitleSheet: {
    backgroundColor: "#111827",
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 10
  },
  liveTitleSheetRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  liveTitleSheetInput: {
    flex: 1,
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
    paddingVertical: 10
  },
  liveTitleSheetHint: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
    marginTop: 8,
    marginBottom: 14
  },
  liveTitleSheetBtn: {
    backgroundColor: "#C9FF35",
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14
  },
  liveTitleSheetBtnDisabled: { opacity: 0.45 },
  liveTitleSheetBtnText: { color: "#111827", fontWeight: "900", fontSize: 15 },
  liveSetupSheet: {
    backgroundColor: "#111827",
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 10
  },
  liveSetupSheetTitle: { color: "#fff", fontWeight: "900", fontSize: 18, marginBottom: 4 },
  liveSetupSheetTopic: { color: "#C9FF35", fontWeight: "700", fontSize: 14, marginBottom: 10 },
  liveSetupActionRow: { flexDirection: "row", gap: 10, marginTop: 8 },
  liveSetupActionBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.45)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: "center",
    gap: 6
  },
  liveSetupActionBtnActive: { backgroundColor: "#C9FF35", borderColor: "#C9FF35" },
  liveSetupActionText: { color: "#C9FF35", fontWeight: "800", fontSize: 13, textAlign: "center" },
  liveSetupActionTextActive: { color: "#111827" },
  liveScheduleFormDark: { gap: 10, marginTop: 12 },
  liveScheduleInputDark: {
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    color: "#fff",
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontWeight: "700"
  },
  liveSchedulePickerInputDark: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  liveSchedulePickerTextDark: { color: "#fff", fontWeight: "800", flex: 1 },
  liveSchedulePickerPlaceholderDark: { color: "rgba(255,255,255,0.45)" },
  liveScheduleHintDark: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
    marginTop: 4
  },
  liveSetupError: { color: "#fca5a5", fontSize: 12, fontWeight: "700", marginTop: 10, textAlign: "center" },
  liveSetupFooterRow: { flexDirection: "row", gap: 10, marginTop: 14 },
  liveSetupCancelBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14
  },
  liveSetupCancelText: { color: "#fff", fontWeight: "800" },
  liveSetupGoBtn: {
    flex: 1.4,
    borderRadius: 12,
    backgroundColor: "#C9FF35",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14
  },
  liveSetupGoBtnDisabled: { opacity: 0.45 },
  liveSetupGoText: { color: "#111827", fontWeight: "900", fontSize: 15 },
  igCamCaptureRowSpacer: { flex: 1 },
  igCamCaptureCluster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  igCamCaptureOuter: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 5,
    borderColor: "#C9FF35",
    backgroundColor: "transparent",
    alignItems: "center",
    justifyContent: "center"
  },
  igCamCaptureInner: {
    width: FILTER_SHUTTER_INNER,
    height: FILTER_SHUTTER_INNER,
    borderRadius: FILTER_SHUTTER_INNER / 2,
    backgroundColor: "#303030"
  },
  igCamCaptureOuterRecording: {
    borderColor: "#ef4444"
  },
  igCamCaptureInnerRecording: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: "#ef4444"
  },
  igCamShutterAa: {
    color: "#C9FF35",
    fontSize: 28,
    fontWeight: "700"
  },
  igCaptureTopTimerSpacer: { flex: 1 },
  reelCountdownBadge: {
    position: "absolute",
    top: 0,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.55)"
  },
  reelCountdownDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#ef4444"
  },
  reelCountdownText: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "800",
    fontVariant: ["tabular-nums"]
  },
  igCamAuxDots: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  igCamAuxDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: "#303030"
  },
  igCamAuxDotSm: {
    width: 11,
    height: 11,
    borderRadius: 6
  },
  igCamFilterActiveName: {
    textAlign: "center",
    alignSelf: "center",
    width: "100%",
    marginBottom: 8,
    color: "#fff",
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.2,
    textShadowColor: "rgba(0,0,0,0.55)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3
  },
  igCamFilterActiveNameSpacer: {
    height: 24,
    marginBottom: 8
  },
  igCamBesideBoomerang: {
    width: 36,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 2
  },
  igCamBesideBoomerangSpacer: {
    width: 8
  },
  igCamRowGalleryBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(40,40,40,0.92)",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.28)",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden"
  },
  igCamRowGalleryBtnImg: {
    width: "100%",
    height: "100%"
  },
  igCamRowGalleryBtnSpacer: {
    width: 40,
    height: 40
  },
  igCamBottomNavSideSpacer: {
    width: 44,
    height: 44
  },
  igCamFilterCenterCluster: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "flex-end",
    minHeight: 108
  },
  igCamFilterCarouselWrap: {
    alignSelf: "stretch",
    width: "100%",
    height: FILTER_SHUTTER_OUTER,
    justifyContent: "center",
    overflow: "visible"
  },
  igCamFilterCarouselContent: {
    alignItems: "center",
    minHeight: FILTER_SHUTTER_OUTER
  },
  igCamFilterCarouselSlot: {
    width: FILTER_CAROUSEL_SLOT,
    height: FILTER_SHUTTER_OUTER,
    alignItems: "center",
    justifyContent: "center"
  },
  igCamFilterShutterOverlay: {
    position: "absolute",
    top: 0,
    zIndex: 4,
    elevation: 4,
    backgroundColor: "transparent"
  },
  igCamFilterBesideRow: {
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 78
  },
  igCamFilterBesideSide: {
    flex: 1,
    minWidth: 0
  },
  igCamFilterBesideSideScroll: {
    flexGrow: 0
  },
  igCamFilterBesideSideContent: {
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
    paddingRight: 10
  },
  igCamFilterBesideSideContentStart: {
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 6,
    paddingLeft: 10
  },
  igCamBesideFilterItem: {
    alignItems: "center",
    justifyContent: "center"
  },
  igCamBesideFilterThumb: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden"
  },
  igCamFlipBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center"
  },
  igCamBottomNav: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 4,
    marginTop: 4,
    marginBottom: 0,
    gap: 4,
    minHeight: 44
  },
  igCamBottomModes: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    flexWrap: "nowrap",
    paddingBottom: 2
  },
  igCamModeItem: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "transparent"
  },
  igCamModeItemOn: {
    borderColor: "#C9FF35",
    backgroundColor: "rgba(201,255,53,0.08)"
  },
  igCamModeItemText: {
    color: "rgba(255,255,255,0.72)",
    fontWeight: "800",
    fontSize: 11,
    letterSpacing: 0.6
  },
  igCamModeItemTextOn: {
    color: "#C9FF35"
  },
  igCamModeItemTextHero: {
    fontSize: 13,
    letterSpacing: 0.8
  },
  igFullScreen: { flex: 1, backgroundColor: "#1f1f1f", justifyContent: "space-between", paddingBottom: 14, paddingHorizontal: 16 },
  igTopControls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  igTopRightControls: { flexDirection: "row", alignItems: "center", gap: 16 },
  igLeftTools: { position: "absolute", left: 16, top: 140, gap: 24, alignItems: "center" },
  igLeftToolsElevated: { zIndex: 30 },
  igLeftToolText: { color: "#fff", fontSize: 34, fontWeight: "500" },
  igLeftToolActive: { color: "#7dd3fc" },
  creativePanelBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
    padding: 16
  },
  creativePanelCard: {
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#e5ece8"
  },
  creativePanelTitle: { fontSize: 18, fontWeight: "800", color: "#1b2422" },
  creativePanelTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  creativePanelDoneGhost: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 16, backgroundColor: APP_LIME_SOFT_BG },
  creativePanelDoneGhostText: { color: "#C9FF35", fontWeight: "800", fontSize: 12 },
  creativeLivePreviewBox: {
    minHeight: 70,
    borderRadius: 10,
    backgroundColor: "#111",
    marginBottom: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10
  },
  creativeLivePreviewText: { textAlign: "center", lineHeight: 34 },
  creativePanelSub: { fontSize: 12, fontWeight: "700", color: "#697774", marginTop: 12, marginBottom: 8 },
  creativePanelHint: { fontSize: 12, color: "#697774", marginBottom: 10 },
  creativePanelInput: {
    minHeight: 72,
    borderWidth: 1,
    borderColor: "#dbe6e1",
    borderRadius: 10,
    padding: 12,
    fontSize: 16,
    color: "#1b2422",
    textAlignVertical: "top"
  },
  fontChipsRow: { flexDirection: "row", gap: 8, paddingRight: 6 },
  fontChip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#dbe6e1",
    backgroundColor: "#f8faf9"
  },
  fontChipOn: { borderColor: APP_LIME, backgroundColor: APP_LIME_SOFT_BG },
  fontChipText: { color: "#4d5f5a", fontWeight: "700", fontSize: 13 },
  fontChipTextOn: { color: "#C9FF35", fontWeight: "800", fontSize: 13 },
  creativePanelDone: {
    marginTop: 16,
    backgroundColor: "#C9FF35",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center"
  },
  creativePanelDoneText: { color: "#fff", fontWeight: "800", fontSize: 16 },
  textColorRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 2 },
  textColorDot: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: "#fff" },
  textColorDotActive: { borderColor: "#C9FF35", transform: [{ scale: 1.08 }] },
  textBackgroundToggle: {
    marginLeft: "auto",
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: "#dbe6e1",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f8faf9"
  },
  textBackgroundToggleActive: { backgroundColor: "#111", borderColor: "#111" },
  textBackgroundToggleText: { color: "#1b2422", fontWeight: "800" },
  textBackgroundToggleActiveText: { color: "#fff" },
  filterGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "space-between" },
  filterChip: { width: "30%", alignItems: "center", marginBottom: 6 },
  filterChipOn: { opacity: 1 },
  filterSwatch: { width: 44, height: 44, borderRadius: 10, marginBottom: 4 },
  filterSwatchNone: { backgroundColor: "#f3f4f6", borderWidth: 2, borderColor: "#d1d5db" },
  filterChipLabel: { fontSize: 11, fontWeight: "600", color: "#4d5f5a", textAlign: "center" },
  editPanelCard: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 18,
    borderWidth: 1,
    borderColor: "#e5ece8"
  },
  editPanelHandle: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#d6dedb",
    marginBottom: 10
  },
  editPanelTitle: {
    fontSize: 18,
    fontWeight: "900",
    color: "#1b2422",
    marginBottom: 10
  },
  editPanelRow: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#e5ece8",
    backgroundColor: "#f8faf9",
    paddingHorizontal: 12,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  editPanelRowLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  editPanelRowText: { color: "#1b2422", fontSize: 14, fontWeight: "800" },
  audioSearchInput: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: "#dbe6e1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#1b2422",
    fontSize: 14,
    backgroundColor: "#f8faf9",
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as const) : null)
  },
  audioSearchStateRow: { marginTop: 10, flexDirection: "row", alignItems: "center", gap: 8 },
  audioSearchStateText: { marginTop: 10, color: "#62706c", fontSize: 12, fontWeight: "600" },
  audioSearchErrorText: { marginTop: 8, color: "#b91c1c", fontSize: 12, fontWeight: "700" },
  audioTrackList: { marginTop: 8, gap: 10, maxHeight: 320, flexGrow: 0, flexShrink: 1 },
  tagPeopleList: { marginTop: 10, maxHeight: 260 },
  audioTrackRow: {
    minHeight: 54,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#dbe6e1",
    backgroundColor: "#f8faf9",
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  audioTrackRowSelected: { borderColor: APP_LIME, backgroundColor: APP_LIME_SOFT_BG },
  audioTrackMeta: { flex: 1, paddingRight: 10 },
  audioTrackTitle: { color: "#1b2422", fontSize: 14, fontWeight: "800" },
  audioTrackArtist: { color: "#62706c", fontSize: 12, marginTop: 2 },
  audioTrackPlayBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "#C9FF35",
    alignItems: "center",
    justifyContent: "center"
  },
  audioActionsRow: { flexDirection: "row", gap: 8, marginTop: 12, zIndex: 2, elevation: 2 },
  audioDoneBtn: {
    flex: 1,
    backgroundColor: "#C9FF35",
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10
  },
  igBottomControls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14
  },
  igThumbPlaceholder: {
    width: 42,
    height: 42,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.6)",
    alignItems: "center",
    justifyContent: "center"
  },
  igCaptureBtn: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 4,
    borderColor: "#fff",
    alignItems: "center",
    justifyContent: "center"
  },
  igCaptureInner: { width: 66, height: 66, borderRadius: 33, backgroundColor: "#fff" },
  igModeRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 18, marginBottom: 4 },
  igModeText: { color: "rgba(255,255,255,0.62)", fontWeight: "700", letterSpacing: 0.8 },
  igModeTextActive: { color: "#fff" },
  igPreviewTopBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 12
  },
  igStoryPreviewTopBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 12,
    paddingHorizontal: 2
  },
  igStoryPreviewRightTools: {
    position: "absolute",
    right: 10,
    top: 0,
    bottom: 0,
    justifyContent: "center",
    gap: 16,
    alignItems: "center",
    zIndex: 20
  },
  igStoryPreviewToolBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center"
  },
  igStoryShareRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 8
  },
  igStorySharePill: {
    flex: 1,
    backgroundColor: "#262626",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#303842"
  },
  igStorySharePillText: {
    color: "#fff",
    fontWeight: "800",
    fontSize: 14
  },
  igStorySendBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "#C9FF35",
    alignItems: "center",
    justifyContent: "center"
  },
  igStorySendBtnDisabled: {
    opacity: 0.45
  },
  igPreviewTitle: { color: "#f8fafc", fontWeight: "900", fontSize: 15 },
  igPreviewAction: { color: "#C9FF35", fontWeight: "900", fontSize: 14 },
  igPreviewActionDisabled: { color: "rgba(201,255,53,0.45)" },
  igMediaPreviewWrap: { flex: 1, borderRadius: 12, overflow: "hidden", backgroundColor: "#262626", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#303842" },
  igPreviewCarousel: { flex: 1, alignSelf: "center" },
  igPreviewCarouselPage: { justifyContent: "center", alignItems: "center" },
  igMediaPreview: { width: "100%", height: "100%" },
  igEmptyPreview: { alignItems: "center", gap: 8 },
  igEmptyPreviewText: { color: "rgba(255,255,255,0.7)" },
  igErrorText: { color: "#fecaca", textAlign: "center", marginTop: 10, fontWeight: "600" },
  igPostToolsRow: {
    marginTop: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  igPostToolPill: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: "#262626",
    borderWidth: 1,
    borderColor: "#303842",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10
  },
  igPostToolText: { marginTop: 4, color: "#f5f7fa", fontSize: 10, fontWeight: "700" },
  igPostNextRow: {
    marginTop: 16,
    alignItems: "flex-end"
  },
  igPostNextBtn: {
    minWidth: 132,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#C9FF35",
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8
  },
  igPostNextBtnDisabled: { opacity: 0.5 },
  igPostNextText: { color: "#111", fontWeight: "900", fontSize: 15 },
  igComposeTopBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 12, paddingHorizontal: 8, backgroundColor: "#1f1f1f", borderBottomWidth: 1, borderBottomColor: "#303842" },
  igComposeTitle: { color: "#f8fafc", fontWeight: "900", fontSize: 15 },
  igComposeShare: { color: "#C9FF35", fontWeight: "900", fontSize: 14 },
  igComposeMediaRow: { backgroundColor: "#1f1f1f", padding: 12, gap: 12, borderTopWidth: 1, borderTopColor: "#303842" },
  igComposeCaptionRow: { flexDirection: "row", gap: 10 },
  igComposeThumb: { width: 88, height: 118, borderRadius: 8, backgroundColor: "#262626" },
  igComposeThumbStripInner: { flexDirection: "row", gap: 6, paddingRight: 6, alignItems: "center" },
  igComposeThumbSmall: { width: 62, height: 62, borderRadius: 8, backgroundColor: "#262626" },
  igComposeCaptionInput: { flex: 1, minHeight: 118, textAlignVertical: "top", color: "#f8fafc", fontWeight: "600" },
  igComposeOptions: {
    marginTop: 16,
    borderTopWidth: 1,
    borderTopColor: "#303842"
  },
  igComposeOptionsInline: {
    borderTopWidth: 1,
    borderTopColor: "#303842"
  },
  igComposeOptionRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: "#303842"
  },
  igComposeOptionLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  igComposeOptionText: { color: "#f8fafc", fontSize: 13, fontWeight: "800" },
  igComposeBody: {
    flex: 1,
    backgroundColor: "#1f1f1f",
    borderTopWidth: 1,
    borderTopColor: "#303842",
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 16,
    minHeight: 200
  },
  igComposeSectionLabel: { color: "#97a0a8", fontSize: 12, fontWeight: "800", marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.6 },
  igComposeCaptionInputFull: {
    width: "100%",
    minHeight: 120,
    maxHeight: 220,
    textAlignVertical: "top",
    color: "#f8fafc",
    fontSize: 16,
    lineHeight: 22,
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: "#262626",
    borderWidth: 1,
    borderColor: "#303842",
    borderRadius: 10,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as const) : null)
  },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0, 0, 0, 0.30)", padding: 16 },
  modalCard: { backgroundColor: "#fff", borderRadius: 18, padding: 14, borderWidth: 1, borderColor: "#e5ece8", marginBottom: 72 },
  sheetHandle: { width: 38, height: 4, borderRadius: 2, backgroundColor: "#d8dfdc", alignSelf: "center", marginBottom: 10 },
  modalTitle: { textAlign: "center", color: "#1b2422", fontWeight: "700", fontSize: 18, marginBottom: 10 },
  modalItemTitle: { color: "#1b2422", fontWeight: "700", fontSize: 14 },
  modalItemSub: { color: "#697774", marginTop: 2, fontSize: 12 },
  helperText: { color: "#6b7976", textAlign: "center", marginBottom: 2 },
  storyActionRow: { flexDirection: "row", gap: 10, marginTop: 10 },
  storyActionBtn: { flex: 1, borderRadius: 12, borderWidth: 1, borderColor: "#dbe6e1", backgroundColor: "#f8faf9", paddingVertical: 12, alignItems: "center" },
  storyActionBtnActive: { borderColor: APP_LIME, backgroundColor: APP_LIME_SOFT_BG },
  storyActionText: { color: "#1b2422", fontWeight: "700" },
  liveScheduleForm: { gap: 10, marginTop: 12 },
  liveScheduleInput: {
    borderWidth: 1,
    borderColor: "#dbe6e1",
    borderRadius: 10,
    backgroundColor: "#f8faf9",
    color: "#1b2422",
    fontWeight: "700",
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  liveScheduleSplitRow: { flexDirection: "row", gap: 10 },
  liveScheduleSplitInput: { flex: 1 },
  liveSchedulePickerInput: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  liveSchedulePickerText: { color: "#1b2422", fontWeight: "800", flex: 1 },
  liveSchedulePickerPlaceholder: { color: "#7f8b88" },
  liveScheduleHint: { marginTop: 10, color: "#4d5f5a", fontSize: 12, fontWeight: "700", textAlign: "center" },
  livePickerBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", alignItems: "center", justifyContent: "center", padding: 18 },
  livePickerCard: {
    width: "100%",
    maxWidth: 360,
    maxHeight: "72%",
    borderRadius: 18,
    backgroundColor: "#fff",
    padding: 14,
    borderWidth: 1,
    borderColor: "#e5ece8"
  },
  livePickerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  livePickerTitle: { color: "#1b2422", fontSize: 17, fontWeight: "900" },
  livePickerList: { gap: 8, paddingBottom: 4 },
  livePickerGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingBottom: 4 },
  livePickerOption: {
    borderWidth: 1,
    borderColor: "#dbe6e1",
    backgroundColor: "#f8faf9",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  liveTimeOption: {
    width: "31%",
    borderWidth: 1,
    borderColor: "#dbe6e1",
    backgroundColor: "#f8faf9",
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 10,
    alignItems: "center"
  },
  livePickerOptionActive: { borderColor: APP_LIME, backgroundColor: APP_LIME_SOFT_BG },
  livePickerOptionTitle: { color: "#1b2422", fontWeight: "900", fontSize: 13 },
  livePickerOptionSub: { marginTop: 2, color: "#6b7976", fontSize: 12, fontWeight: "700" },
  selectedText: { marginTop: 8, color: "#4d5f5a", fontSize: 12 },
  input: {
    marginTop: 8,
    backgroundColor: "#f8faf9",
    borderWidth: 1,
    borderColor: "#dbe6e1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  errorText: { color: "#b91c1c", marginTop: 8, fontWeight: "600" },
  actionsRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  secondaryBtn: { flex: 1, borderWidth: 1, borderColor: "#c6d5cf", borderRadius: 10, alignItems: "center", paddingVertical: 10 },
  secondaryBtnText: { color: "#4d5f5a", fontWeight: "700" },
  primaryBtn: { marginTop: 10, backgroundColor: "#C9FF35", borderRadius: 10, alignItems: "center", justifyContent: "center", paddingVertical: 10 },
  primaryBtnText: { color: "#fff", fontWeight: "700" }
});
