import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Image,
  InteractionManager,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ViewToken
} from "react-native";
import { Audio, InterruptionModeAndroid, InterruptionModeIOS } from "expo-av";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../auth/AuthContext";
import { navigateToMyProfile, navigateToPublicProfile } from "../navigation/navigationRef";
import { registerPostsReelModalBack } from "../navigation/postsReelModalBridge";
import { stripLegacyCloudinaryUrl, isVideoMediaUrl } from "../utils/mediaUrls";
import { UserAvatar } from "./UserAvatar";
import { ContainedAppVideo, type ContainedAppVideoHandle } from "./ContainedAppVideo";
import { prefetchPostMedia, prefetchUpcomingPosts } from "../utils/feedMediaPrefetch";
import type { AppPlaybackStatus } from "../utils/videoPlaybackStatus";
import { StoryRingAvatar } from "./StoryRingAvatar";
import { StoryTextOverlay } from "./StoryTextOverlay";
import { CommentComposerBar, commentPlaceholderForPost } from "./CommentComposerBar";
import { PostShareSheet, type SharePeer } from "./PostShareSheet";
import * as Clipboard from "expo-clipboard";
import { PostOptionsSheet } from "./PostOptionsSheet";
import { PostReportSheet } from "./PostReportSheet";
import { PostRepostSheet } from "./PostRepostSheet";
import { RepostAttribution } from "./RepostAttribution";
import { LiveReelSeekBar } from "./LiveReelSeekBar";
import { setReelProgress } from "../utils/reelProgressStore";
import { shownResharesCount, latestResharersForDisplay, removePostFromHomeFeedCache } from "../social/homeFeedCache";
import { emitPostDeleted } from "../navigation/postDeletedBridge";
import { useLanguage } from "../localization/LanguageContext";
import {
  formatDisplayName,
  formatFeedText,
  formatReelCaption,
  postMusicDisplayLabel,
  postShowsMusicRow,
  resolvePersonDisplayName,
  stripInternalCaptionPrefix
} from "../localization/feedDisplay";
import {
  createHomePostComment,
  deleteHomePost,
  fetchHomePostComments,
  HomePost,
  likeHomePost,
  saveHomePost,
  unlikeHomePost,
  unsaveHomePost
} from "../services/api";
import {
  addLocalCommentForPost,
  getLocalCommentsForPost,
  setLocalPostLikedByIdentity
} from "../social/localEngagementStore";
import { APP_DARK_BG, APP_LIME } from "../theme/appColors";
import { useModalTopChromeInset } from "../theme/topChromeInset";

import { reelGridStillUri, postShowsVolumeControl } from "../utils/reelGrid";
import { buildPostShareLink } from "../utils/postShare";
const REEL_LIKE_COLOR = "#ffffff";
const REEL_ACTION_ICON = 22;
const REEL_ACTION_ICON_LIKE = 24;

type HomeCommentRow = {
  id: string;
  user: string;
  text: string;
  likes: number;
  createdAt?: string;
  parentCommentId?: string;
  avatarUrl?: string;
};

export type PostsReelViewerModalProps = {
  visible: boolean;
  posts: HomePost[];
  initialIndex: number;
  initialCommentsPostId?: number | null;
  onClose: () => void;
  /** Active reel when the viewer closes — lets the home feed resume scroll/playback. */
  onExit?: (postId: number | null) => void;
  onPostsChange: (posts: HomePost[]) => void;
  /** When true, viewer can delete posts owned by the signed-in user (profile Posts/Reels tabs). */
  canDeleteOwnPosts?: boolean;
  followingPeers?: SharePeer[];
  onAddToStory?: (post: HomePost) => void | Promise<void>;
};

function normalizeIdentity(value: string) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function viewerOwnsPost(post: HomePost, viewer: { id: number; fullName?: string } | null) {
  if (!viewer) return false;
  const postUserId = Number(post.userId);
  const normalizedPostName = normalizeIdentity(post.userName);
  const normalizedCurrentUserName = normalizeIdentity(viewer.fullName || "");
  return (
    (postUserId > 0 && postUserId === Number(viewer.id)) ||
    (!postUserId && normalizedPostName.length > 0 && normalizedPostName === normalizedCurrentUserName)
  );
}

function postAuthorAvatarUri(
  post: HomePost,
  viewer: { id?: number; fullName?: string; avatarUrl?: string } | null | undefined
): string | undefined {
  const fromPost = stripLegacyCloudinaryUrl(post.authorAvatarUrl);
  if (fromPost) return fromPost;
  if (viewer != null && Number.isFinite(Number(viewer.id)) && Number(viewer.id) > 0) {
    if (viewerOwnsPost(post, { id: Number(viewer.id), fullName: viewer.fullName })) {
      const u = stripLegacyCloudinaryUrl(viewer.avatarUrl);
      if (u) return u;
    }
  }
  return undefined;
}

function postImageGallery(post: HomePost | null | undefined): string[] {
  if (!post) return [];
  const raw = Array.isArray(post.imageUrls) ? post.imageUrls : [];
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const u of raw) {
    const s = String(u || "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    ordered.push(s);
  }
  if (ordered.length > 1) return ordered;
  if (ordered.length === 1) return ordered;
  const single = String(post.imageUrl || "").trim();
  return single ? [single] : [];
}

function carouselIndexFromOffset(offsetX: number, pageWidth: number, maxIndex: number): number {
  if (pageWidth <= 0) return 0;
  const idx = Math.round(offsetX / pageWidth);
  return Math.min(maxIndex, Math.max(0, idx));
}

function reelCreativeFilterTint(filter?: string): string | null {
  switch (String(filter || "").toLowerCase()) {
    case "warm":
      return "rgba(255, 190, 100, 0.22)";
    case "cool":
      return "rgba(100, 180, 255, 0.2)";
    case "mono":
      return "rgba(80, 80, 80, 0.3)";
    case "vivid":
      return "rgba(255, 60, 160, 0.12)";
    case "sunset":
      return "rgba(255, 120, 60, 0.24)";
    case "noir":
      return "rgba(0, 0, 0, 0.34)";
    default:
      return null;
  }
}

function reelCreativeTextColor(textColor?: string): string {
  switch (String(textColor || "").toLowerCase()) {
    case "black":
      return "#111111";
    case "yellow":
      return "#FFE066";
    case "pink":
      return "#FF66C4";
    case "blue":
      return "#66D2FF";
    case "green":
      return "#86EFAC";
    default:
      return "#FFFFFF";
  }
}

function ReelLikeBurst({
  postId,
  trigger,
  seenRef
}: {
  postId: number;
  trigger: number;
  seenRef: React.MutableRefObject<Record<number, number>>;
}) {
  const [hearts, setHearts] = useState<
    Array<{ id: string; progress: Animated.Value; leftPct: number; topPct: number; xFrom: number; xTo: number; yLift: number; size: number; delay: number }>
  >([]);

  useEffect(() => {
    if (!trigger) return;
    const seen = seenRef.current[postId] || 0;
    if (trigger <= seen) return;
    seenRef.current[postId] = trigger;
    const created = Array.from({ length: 10 }, (_, idx) => ({
      id: `${trigger}-${idx}`,
      progress: new Animated.Value(0),
      leftPct: 8 + Math.random() * 84,
      topPct: 16 + Math.random() * 66,
      xFrom: Math.round((Math.random() - 0.5) * 18),
      xTo: Math.round((Math.random() - 0.5) * 72),
      yLift: 65 + Math.round(Math.random() * 70),
      size: 18 + Math.round(Math.random() * 20),
      delay: idx * 40
    }));
    setHearts(created);
    created.forEach((h) => {
      Animated.sequence([
        Animated.delay(h.delay),
        Animated.timing(h.progress, { toValue: 1, duration: 900, useNativeDriver: true })
      ]).start();
    });
    const timer = setTimeout(() => setHearts([]), 1200);
    return () => clearTimeout(timer);
  }, [postId, seenRef, trigger]);

  if (!hearts.length) return null;
  return (
    <View style={styles.reelLikeBurstLayer} pointerEvents="none">
      {hearts.map((h) => (
        <Animated.View
          key={h.id}
          style={{
            position: "absolute",
            left: `${h.leftPct}%`,
            top: `${h.topPct}%`,
            opacity: h.progress.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 1, 0] }),
            transform: [
              { translateX: h.progress.interpolate({ inputRange: [0, 1], outputRange: [h.xFrom, h.xTo] }) },
              { translateY: h.progress.interpolate({ inputRange: [0, 1], outputRange: [0, -h.yLift] }) },
              { scale: h.progress.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0.4, 1.15, 0.85] }) }
            ]
          }}
        >
          <Ionicons name="heart" size={h.size} color="#C9FF35" />
        </Animated.View>
      ))}
    </View>
  );
}

function normalizeCommentRow(c: Partial<HomeCommentRow> & Record<string, unknown>): HomeCommentRow {
  const pidRaw = c.parentCommentId ?? c["parent_comment_id"];
  const parentCommentId =
    pidRaw != null && String(pidRaw).trim() !== "" && String(pidRaw) !== "null" ? String(pidRaw).trim() : undefined;
  const avRaw = c.avatarUrl ?? c["avatar_url"];
  const avatarUrl = typeof avRaw === "string" && avRaw.trim() ? avRaw.trim() : undefined;
  return {
    id: String(c.id ?? ""),
    user: String(c.user ?? ""),
    text: String(c.text ?? ""),
    likes: Number.isFinite(Number(c.likes)) ? Number(c.likes) : 0,
    createdAt: typeof c.createdAt === "string" ? c.createdAt : c.createdAt != null ? String(c.createdAt) : undefined,
    parentCommentId,
    ...(avatarUrl ? { avatarUrl } : {})
  };
}

function mergeRemoteAndLocalComments(remote: HomeCommentRow[], local: HomeCommentRow[]): HomeCommentRow[] {
  const remoteIds = new Set(remote.map((c) => String(c.id)));
  const merged = [...remote];
  for (const c of local) {
    if (!remoteIds.has(String(c.id))) merged.push(c);
  }
  return merged.sort((a, b) => {
    const ta = Date.parse(a.createdAt || "") || 0;
    const tb = Date.parse(b.createdAt || "") || 0;
    return tb - ta || String(b.id).localeCompare(String(a.id));
  });
}

function commentAgeLabel(createdAt?: string): string {
  const ms = Date.parse(String(createdAt || ""));
  if (!Number.isFinite(ms)) return "";
  const diffMs = Date.now() - ms;
  const mins = Math.max(1, Math.floor(diffMs / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.floor(days / 365)}y`;
}

export function PostsReelViewerModal({
  visible,
  posts,
  initialIndex,
  initialCommentsPostId = null,
  onClose,
  onExit,
  onPostsChange,
  canDeleteOwnPosts = false,
  followingPeers,
  onAddToStory
}: PostsReelViewerModalProps) {
  const { user, token } = useAuth();
  const { t, language } = useLanguage();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const [viewerPosts, setViewerPosts] = useState<HomePost[]>([]);
  const [playingPostId, setPlayingPostId] = useState<number | null>(null);
  const [viewerSession, setViewerSession] = useState(0);
  const [modalPlayerReady, setModalPlayerReady] = useState(false);
  const [viewerSurfaceReady, setViewerSurfaceReady] = useState(false);
  const viewerSurfaceReadyRef = useRef(false);
  viewerSurfaceReadyRef.current = viewerSurfaceReady;
  const [viewerViewport, setViewerViewport] = useState({ width: 0, height: 0 });
  const ignoreViewabilityUntilRef = useRef(0);
  const [isReelMuted, setIsReelMuted] = useState(Platform.OS === "web");
  const [reelUserPaused, setReelUserPaused] = useState(false);
  const [reelMuteFeedback, setReelMuteFeedback] = useState<"muted" | "unmuted" | null>(null);
  const [likeBusyByPostId, setLikeBusyByPostId] = useState<Record<number, boolean>>({});
  const likeToggleInFlightRef = useRef<Record<number, boolean>>({});
  const postLikedByIdRef = useRef<Record<number, boolean>>({});
  const viewerPostsRef = useRef(viewerPosts);
  viewerPostsRef.current = viewerPosts;
  const [reelLikeBurstByPostId, setReelLikeBurstByPostId] = useState<Record<number, number>>({});
  const [carouselPageByPostId, setCarouselPageByPostId] = useState<Record<number, number>>({});
  const [activeCommentsPost, setActiveCommentsPost] = useState<HomePost | null>(null);
  const [commentsByPost, setCommentsByPost] = useState<Record<number, HomeCommentRow[]>>({});
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const commentSubmittingRef = useRef(false);
  const [optionsPost, setOptionsPost] = useState<HomePost | null>(null);
  const [reportTargetPost, setReportTargetPost] = useState<HomePost | null>(null);
  const [saveBusyByPostId, setSaveBusyByPostId] = useState<Record<number, boolean>>({});
  const [shareTargetPost, setShareTargetPost] = useState<HomePost | null>(null);
  const [repostTargetPost, setRepostTargetPost] = useState<HomePost | null>(null);

  const reelLikeBurstSeenRef = useRef<Record<number, number>>({});
  const reelVideoHandlesRef = useRef<Record<number, ContainedAppVideoHandle | null>>({});
  const reelTapTsRef = useRef<Record<number, number>>({});
  const reelTapTimeoutRef = useRef<Record<number, ReturnType<typeof setTimeout> | null>>({});
  const reelMuteFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commentsFetchSeqRef = useRef(0);
  const reelViewerListRef = useRef<FlatList<HomePost> | null>(null);
  const playingPostIdRef = useRef(playingPostId);
  playingPostIdRef.current = playingPostId;

  const requestClose = useCallback(() => {
    const exitPostId = playingPostIdRef.current;
    onClose();
    InteractionManager.runAfterInteractions(() => {
      onExit?.(exitPostId);
    });
  }, [onClose, onExit]);

  useEffect(() => {
    registerPostsReelModalBack(visible, visible ? requestClose : null);
    return () => registerPostsReelModalBack(false, null);
  }, [requestClose, visible]);

  useEffect(() => {
    for (const p of viewerPosts) {
      postLikedByIdRef.current[p.id] = !!p.viewerHasLiked;
    }
  }, [viewerPosts]);

  useEffect(() => {
    const keepOn = visible && playingPostId != null && !reelUserPaused;
    if (!keepOn) {
      void deactivateKeepAwake("reel-viewer").catch(() => undefined);
      return;
    }
    void activateKeepAwakeAsync("reel-viewer").catch(() => undefined);
    return () => {
      void deactivateKeepAwake("reel-viewer").catch(() => undefined);
    };
  }, [visible, playingPostId, reelUserPaused]);

  const readPostEngagement = useCallback((postId: number, fallback?: HomePost) => {
    const p = viewerPostsRef.current.find((row) => row.id === postId) || fallback;
    const liked = !!(postLikedByIdRef.current[postId] ?? p?.viewerHasLiked);
    const count = Math.max(0, Number(p?.likesCount) || 0);
    return { liked, count };
  }, []);

  const displayPersonName = useCallback((name: string) => formatDisplayName(name, language, t), [language, t]);
  const displayFeedCopy = useCallback((text: string) => formatFeedText(text, language, t), [language, t]);
  const displayPostCaption = useCallback(
    (caption?: string | null) => formatReelCaption(caption, language, t),
    [language, t]
  );

  const openPostAuthorProfile = useCallback(
    (post: HomePost) => {
      const postUserId = Number(post.userId);
      const isOwn = viewerOwnsPost(post, user ? { id: user.id, fullName: user.fullName } : null);
      requestClose();
      if (isOwn) {
        navigateToMyProfile();
        return;
      }
      navigateToPublicProfile({
        userId: postUserId > 0 ? postUserId : undefined,
        userName: resolvePersonDisplayName({ fullName: post.userName, fallback: post.userName }),
        avatarUrl: post.authorAvatarUrl ?? null
      });
    },
    [requestClose, user]
  );

  const openReposterProfile = useCallback(
    (post: HomePost, person?: { userId?: number; fullName: string; avatarUrl?: string | null }) => {
      const fromPerson = person
        ? {
            userId: Number(person.userId) || 0,
            userName: String(person.fullName || "").trim() || "User",
            avatarUrl: person.avatarUrl ?? null
          }
        : null;
      const fromRepost = post.repost
        ? {
            userId: Number(post.repost.byUserId) || 0,
            userName: String(post.repost.byUserName || "").trim() || "User",
            avatarUrl: post.repost.byAvatarUrl ?? null
          }
        : null;
      const target = fromPerson || fromRepost;
      if (!target) return;
      const isOwn = target.userId > 0 && target.userId === Number(user?.id);
      requestClose();
      if (isOwn) {
        navigateToMyProfile();
        return;
      }
      navigateToPublicProfile({
        userId: target.userId > 0 ? target.userId : undefined,
        userName: resolvePersonDisplayName({ fullName: target.userName, fallback: target.userName }),
        avatarUrl: target.avatarUrl
      });
    },
    [requestClose, user?.id]
  );

  const applyPosts = useCallback(
    (updater: (prev: HomePost[]) => HomePost[]) => {
      setViewerPosts((prev) => {
        const next = updater(prev);
        onPostsChange(next);
        return next;
      });
    },
    [onPostsChange]
  );

  useEffect(() => {
    if (!visible) {
      setPlayingPostId(null);
      setActiveCommentsPost(null);
      setOptionsPost(null);
      setCommentDraft("");
      setModalPlayerReady(false);
      viewerSurfaceReadyRef.current = false;
      setViewerSurfaceReady(false);
      setViewerViewport({ width: 0, height: 0 });
      return;
    }
    const nextPosts = posts.length ? posts : [];
    setViewerPosts(nextPosts);
  }, [visible, posts]);

  useEffect(() => {
    if (!visible) return;
    const ix = Math.max(0, Math.min(initialIndex, Math.max(0, posts.length - 1)));
    const post = posts[ix];
    const nextPlayingId = post?.id ?? null;
    setPlayingPostId(nextPlayingId);
    setIsReelMuted(Platform.OS === "web");
    setReelUserPaused(false);
    setReelMuteFeedback(null);
    ignoreViewabilityUntilRef.current = Date.now() + 250;
    viewerSurfaceReadyRef.current = false;
    setViewerSurfaceReady(false);
    setViewerSession((s) => s + 1);
    setModalPlayerReady(true);
  }, [visible, initialIndex]);

  const armModalPlayer = useCallback(() => {
    setModalPlayerReady(true);
  }, []);

  useEffect(() => {
    if (!visible || Platform.OS === "web") return;
    void Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      staysActiveInBackground: true,
      interruptionModeIOS: InterruptionModeIOS.MixWithOthers,
      shouldDuckAndroid: true,
      interruptionModeAndroid: InterruptionModeAndroid.DuckOthers,
      playThroughEarpieceAndroid: false
    });
  }, [visible]);

  useEffect(() => {
    setReelUserPaused(false);
  }, [playingPostId]);

  const triggerReelLikeBurst = useCallback((postId: number) => {
    setReelLikeBurstByPostId((prev) => ({ ...prev, [postId]: (prev[postId] || 0) + 1 }));
  }, []);

  const togglePostLike = useCallback(
    async (post: HomePost) => {
      const postId = post.id;
      if (likeToggleInFlightRef.current[postId]) return;
      likeToggleInFlightRef.current[postId] = true;
      const { liked: likedNow, count: countNow } = readPostEngagement(postId, post);
      const nextLiked = !likedNow;
      const prevSnapshot = { liked: likedNow, count: countNow };

      applyPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? { ...p, viewerHasLiked: nextLiked, likesCount: Math.max(0, p.likesCount + (nextLiked ? 1 : -1)) }
            : p
        )
      );
      postLikedByIdRef.current = { ...postLikedByIdRef.current, [postId]: nextLiked };

      void setLocalPostLikedByIdentity(post.id, {
        name: user?.fullName || user?.username || "You",
        key: user?.username || user?.email || "",
        userId: user?.id
      }, nextLiked).then((localResult) => {
        applyPosts((prev) =>
          prev.map((p) =>
            p.id === postId
              ? {
                  ...p,
                  viewerHasLiked: localResult.liked
                }
              : p
          )
        );
        postLikedByIdRef.current = { ...postLikedByIdRef.current, [postId]: localResult.liked };
      });

      if (!token) {
        likeToggleInFlightRef.current[postId] = false;
        return;
      }

      setLikeBusyByPostId((prev) => ({ ...prev, [postId]: true }));
      try {
        const res = nextLiked ? await likeHomePost(token, postId) : await unlikeHomePost(token, postId);
        applyPosts((prev) =>
          prev.map((p) =>
            p.id === postId ? { ...p, viewerHasLiked: res.liked, likesCount: res.likesCount ?? p.likesCount } : p
          )
        );
        postLikedByIdRef.current = { ...postLikedByIdRef.current, [postId]: res.liked };
      } catch {
        applyPosts((prev) =>
          prev.map((p) => (p.id === postId ? { ...p, viewerHasLiked: prevSnapshot.liked, likesCount: prevSnapshot.count } : p))
        );
        postLikedByIdRef.current = { ...postLikedByIdRef.current, [postId]: prevSnapshot.liked };
      } finally {
        setLikeBusyByPostId((prev) => ({ ...prev, [postId]: false }));
        likeToggleInFlightRef.current[postId] = false;
      }
    },
    [applyPosts, readPostEngagement, token, user?.email, user?.fullName, user?.id, user?.username]
  );

  const applyRepostState = useCallback(
    (postId: number, reshared: boolean, quoteCaption?: string, resharesCount?: number, recentResharers?: HomePost["recentResharers"]) => {
      applyPosts((prev) =>
        prev.map((p) => {
          if (p.id !== postId) return p;
          const nextResharesCount =
            resharesCount ??
            Math.max(
              0,
              (p.resharesCount ?? 0) + (reshared && !p.viewerHasReshared ? 1 : !reshared && p.viewerHasReshared ? -1 : 0)
            );
          let nextResharers = p.recentResharers;
          if (recentResharers) {
            nextResharers = recentResharers;
          } else if (user) {
            const meId = Number(user.id);
            const withoutMe = (p.recentResharers || []).filter((r) => Number(r.userId) !== meId);
            if (reshared) {
              nextResharers = [
                {
                  userId: meId,
                  fullName: String(user.fullName || "").trim() || "You",
                  avatarUrl: user.avatarUrl ?? null
                },
                ...withoutMe
              ].slice(0, 4);
            } else {
              nextResharers = withoutMe.slice(0, 4);
            }
          }
          return {
            ...p,
            viewerHasReshared: reshared,
            resharesCount: nextResharesCount,
            recentResharers: nextResharers,
            ...(quoteCaption !== undefined ? { reshareQuoteCaption: quoteCaption } : {})
          };
        })
      );
    },
    [applyPosts, user]
  );

  const onReelStatusUpdate = useCallback((postId: number, status: AppPlaybackStatus) => {
    if (!status.isLoaded) return;
    setReelProgress(
      postId,
      Number(status.positionMillis || 0),
      Math.max(1, Number(status.durationMillis || 0))
    );
  }, []);

  const onReelSurfaceTap = useCallback(
    (post: HomePost) => {
      if (!post.videoUrl && !postImageGallery(post).length) return;
      const now = Date.now();
      const lastTap = reelTapTsRef.current[post.id] || 0;
      if (now - lastTap <= 420) {
        const pending = reelTapTimeoutRef.current[post.id];
        if (pending) clearTimeout(pending);
        reelTapTimeoutRef.current[post.id] = null;
        reelTapTsRef.current[post.id] = 0;
        triggerReelLikeBurst(post.id);
        if (!postLikedByIdRef.current[post.id]) void togglePostLike(post);
        return;
      }
      reelTapTsRef.current[post.id] = now;
      const pending = reelTapTimeoutRef.current[post.id];
      if (pending) clearTimeout(pending);
      reelTapTimeoutRef.current[post.id] = setTimeout(() => {
        reelTapTimeoutRef.current[post.id] = null;
        if (!post.videoUrl) return;
        setReelUserPaused((prev) => {
          const next = !prev;
          setIsReelMuted(next);
          setReelMuteFeedback(null);
          return next;
        });
      }, 220);
    },
    [togglePostLike, triggerReelLikeBurst]
  );

  const openCommentsForPost = useCallback(
    (post: HomePost) => {
      setActiveCommentsPost(post);
      setCommentDraft("");
      const reqKey = ++commentsFetchSeqRef.current;
      setCommentsLoading(true);
      void (async () => {
        let remote: HomeCommentRow[] = [];
        try {
          const data = await fetchHomePostComments(post.id, token ?? null);
          remote = (data.comments ?? []).map((x) => normalizeCommentRow(x as HomeCommentRow & Record<string, unknown>));
        } catch {
          remote = [];
        }
        if (reqKey !== commentsFetchSeqRef.current) return;
        const localRowsRaw = await getLocalCommentsForPost(post.id);
        if (reqKey !== commentsFetchSeqRef.current) return;
        const localRows = localRowsRaw.map((x) => normalizeCommentRow(x as HomeCommentRow & Record<string, unknown>));
        setCommentsByPost((prev) => ({ ...prev, [post.id]: mergeRemoteAndLocalComments(remote, localRows) }));
        setCommentsLoading(false);
      })();
    },
    [token]
  );

  useEffect(() => {
    if (!visible || !initialCommentsPostId || !viewerPosts.length) return;
    const targetPost = viewerPosts.find((p) => p.id === initialCommentsPostId);
    if (!targetPost) return;
    const timer = setTimeout(() => {
      openCommentsForPost(targetPost);
    }, 80);
    return () => clearTimeout(timer);
  }, [initialCommentsPostId, openCommentsForPost, viewerPosts, visible]);

  const submitComment = useCallback(async () => {
    const text = commentDraft.trim();
    if (!text || !activeCommentsPost || commentSubmittingRef.current) return;
    commentSubmittingRef.current = true;
    setCommentSubmitting(true);
    const post = activeCommentsPost;

    try {
    if (token) {
      try {
        const res = await createHomePostComment(token, post.id, text);
        const row: HomeCommentRow = {
          id: String(res.comment.id),
          user: res.comment.user || user?.fullName || "You",
          text: res.comment.text || text,
          likes: res.comment.likes ?? 0,
          createdAt: new Date().toISOString(),
          ...(user?.avatarUrl ? { avatarUrl: user.avatarUrl } : {})
        };
        setCommentsByPost((prev) => {
          const list = prev[post.id] ?? [];
          const withoutDup = list.filter((c) => String(c.id) !== row.id);
          return { ...prev, [post.id]: [row, ...withoutDup] };
        });
        applyPosts((prev) =>
          prev.map((p) => (p.id === post.id ? { ...p, commentsCount: res.commentsCount ?? (p.commentsCount ?? 0) + 1 } : p))
        );
        setCommentDraft("");
        return;
      } catch {
        Alert.alert(t("shareFailed"), "Could not post comment. Check your connection and try again.");
        return;
      }
    }

    const localRow = await addLocalCommentForPost({
      postId: post.id,
      user: user?.fullName || "You",
      userKey: user?.username || user?.email,
      text
    });
    if (!localRow) return;
    setCommentsByPost((prev) => {
      const list = prev[post.id] ?? [];
      const row = normalizeCommentRow(localRow as HomeCommentRow & Record<string, unknown>);
      return { ...prev, [post.id]: [row, ...list] };
    });
    applyPosts((prev) =>
      prev.map((p) => (p.id === post.id ? { ...p, commentsCount: (p.commentsCount ?? 0) + 1 } : p))
    );
    setCommentDraft("");
    } finally {
      commentSubmittingRef.current = false;
      setCommentSubmitting(false);
    }
  }, [activeCommentsPost, applyPosts, commentDraft, t, token, user?.avatarUrl, user?.fullName]);

  const confirmDeletePost = useCallback(
    (post: HomePost) => {
      if (!canDeleteOwnPosts || !viewerOwnsPost(post, user ? { id: user.id, fullName: user.fullName } : null)) return;
      if (!token) {
        Alert.alert(t("loginRequired"), t("loginRequiredDelete"));
        return;
      }

      const runDelete = async () => {
        try {
          await deleteHomePost(token, post.id);
          setOptionsPost(null);
          applyPosts((prev) => {
            const deletedIx = prev.findIndex((p) => p.id === post.id);
            const next = prev.filter((p) => p.id !== post.id);
            if (next.length === 0) {
              requestClose();
            } else {
              setPlayingPostId((cur) => {
                if (cur !== post.id) return cur;
                const nextIx = Math.min(deletedIx >= 0 ? deletedIx : 0, next.length - 1);
                return next[nextIx]?.id ?? next[0]?.id ?? null;
              });
            }
            return next;
          });
          emitPostDeleted(post.id);
          void removePostFromHomeFeedCache(post.id, user?.id);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : "Could not delete this post.";
          if (Platform.OS === "web" && typeof window !== "undefined") window.alert(msg);
          else Alert.alert(t("deleteFailed"), msg);
        }
      };

      setOptionsPost(null);
      if (Platform.OS === "web" && typeof window !== "undefined") {
        setTimeout(() => {
          if (!window.confirm(`${t("deletePostTitle")} ${t("deletePostBody")}`)) return;
          void runDelete();
        }, 0);
        return;
      }

      Alert.alert(t("deletePostTitle"), t("deletePostBody"), [
        { text: t("cancel"), style: "cancel" },
        { text: t("deleteConfirm"), style: "destructive", onPress: () => void runDelete() }
      ]);
    },
    [applyPosts, canDeleteOwnPosts, onClose, requestClose, t, token, user]
  );

  const togglePostSave = useCallback(
    async (post: HomePost) => {
      if (!token) {
        Alert.alert(t("loginRequired"), t("loginRequiredSave"));
        return;
      }
      setSaveBusyByPostId((prev) => ({ ...prev, [post.id]: true }));
      try {
        const res = post.viewerHasSaved ? await unsaveHomePost(token, post.id) : await saveHomePost(token, post.id);
        applyPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, viewerHasSaved: res.saved } : p)));
        setOptionsPost((cur) => (cur?.id === post.id ? { ...cur, viewerHasSaved: res.saved } : cur));
      } catch {
        Alert.alert(t("savePostFailed"));
      } finally {
        setSaveBusyByPostId((prev) => ({ ...prev, [post.id]: false }));
      }
    },
    [applyPosts, t, token]
  );

  const onCopyPostLink = useCallback(
    async (post: HomePost) => {
      try {
        await Clipboard.setStringAsync(buildPostShareLink(post));
        setOptionsPost(null);
        Alert.alert(t("copied"), t("copiedPostLink"));
      } catch {
        Alert.alert(t("copyFailedTitle"), t("copyFailed"));
      }
    },
    [t]
  );

  const onNotInterestedInPost = useCallback(
    (post: HomePost) => {
      applyPosts((prev) => {
        const deletedIx = prev.findIndex((p) => p.id === post.id);
        const next = prev.filter((p) => p.id !== post.id);
        if (next.length === 0) {
          requestClose();
        } else {
          setPlayingPostId((cur) => {
            if (cur !== post.id) return cur;
            const nextIx = Math.min(deletedIx >= 0 ? deletedIx : 0, next.length - 1);
            return next[nextIx]?.id ?? next[0]?.id ?? null;
          });
        }
        return next;
      });
      setOptionsPost(null);
      Alert.alert(t("gotItHidePost"), t("gotItHidePostMsg"));
    },
    [applyPosts, requestClose, t]
  );

  const onReportPost = useCallback(
    (post: HomePost) => {
      setOptionsPost(null);
      if (!token) {
        Alert.alert(t("loginRequired"), t("loginRequiredReport"));
        return;
      }
      setReportTargetPost(post);
    },
    [token, t]
  );

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    if (Date.now() < ignoreViewabilityUntilRef.current) return;
    const ordered = viewableItems
      .filter((v) => v.isViewable && v.item != null)
      .map((v) => ({ post: v.item as HomePost, index: v.index ?? 0 }))
      .sort((a, b) => a.index - b.index);
    if (!ordered.length) return;
    const primary = ordered[ordered.length - 1];
    setPlayingPostId(primary.post.id);
    prefetchPostMedia(primary.post);
    prefetchUpcomingPosts(viewerPostsRef.current, primary.index, 1);
  }, []);

  const viewabilityCallbackRef = useRef(onViewableItemsChanged);
  viewabilityCallbackRef.current = onViewableItemsChanged;

  const onViewableItemsChangedRef = useRef((info: { viewableItems: ViewToken[]; changed: ViewToken[] }) => {
    viewabilityCallbackRef.current(info);
  });

  const viewabilityConfig = useMemo(() => ({ itemVisiblePercentThreshold: 35, minimumViewTime: 0 }), []);

  const viewerPageH = viewerViewport.height > 0 ? viewerViewport.height : windowHeight;
  const viewerPageW = viewerViewport.width > 0 ? viewerViewport.width : windowWidth;

  const onReelViewerMomentumEnd = useCallback(
    (offsetY: number) => {
      if (!visible || viewerPageH <= 0 || !viewerPosts.length) return;
      const index = Math.max(0, Math.min(viewerPosts.length - 1, Math.round(offsetY / viewerPageH)));
      const post = viewerPosts[index];
      setPlayingPostId(post?.id ?? null);
      if (post) {
        prefetchPostMedia(post);
        prefetchUpcomingPosts(viewerPosts, index, 1);
      }
    },
    [visible, viewerPosts, viewerPageH]
  );

  const intendedPlayingId = useMemo(() => {
    if (!visible || !posts.length) return null;
    const ix = Math.max(0, Math.min(initialIndex, posts.length - 1));
    return posts[ix]?.id ?? null;
  }, [initialIndex, posts, visible]);

  const effectivePlayingId = playingPostId ?? intendedPlayingId;
  const modalTopInset = useModalTopChromeInset();

  const reelBottomInset = useMemo(() => {
    if (Platform.OS === "android") return Math.max(insets.bottom, 24);
    return Math.max(insets.bottom, 16);
  }, [insets.bottom]);

  const renderReelPage = useCallback(
    ({ item: post, index }: { item: HomePost; index: number }) => {
      const pageH = viewerPageH;
      const reelContentWidth = viewerPageW;
      const isActiveVideo = Number(effectivePlayingId) === Number(post.id) && !!post.videoUrl;
      const activeIdx = viewerPosts.findIndex((p) => Number(p.id) === Number(effectivePlayingId));
      const nearActive = activeIdx >= 0 && Math.abs(index - activeIdx) <= 1;
      const mountVideo = !!post.videoUrl && (isActiveVideo || nearActive);
      const shouldPlayVideo = isActiveVideo && !reelUserPaused;
      const gallery = postImageGallery(post);
      const isCarousel = gallery.length > 1;
      const carouselPage = carouselPageByPostId[post.id] ?? 0;
      const thumbUri = reelGridStillUri(post);
      const reelPoster = reelGridStillUri(post);
      const creativeMeta = post.creativeMeta || {};
      const creativeTint = reelCreativeFilterTint(creativeMeta.filter);
      const creativeOverlayTextRaw = String(creativeMeta.overlayText || "").trim();
      const creativeTextColor = reelCreativeTextColor(creativeMeta.textColor);
      const musicLabel = postMusicDisplayLabel(post, language, t);
      const showMusicRow = postShowsMusicRow(post) && !!musicLabel;
      const reelCaptionText = displayPostCaption(post.caption);
      const reelDisplayName = displayPersonName(post.userName);
      const reelOverlayText = creativeOverlayTextRaw ? displayFeedCopy(creativeOverlayTextRaw) : "";
      const showVolumeControl = postShowsVolumeControl(post);
      const postComments = commentsByPost[post.id] ?? [];
      const shownCommentsCount = Math.max(Number(post.commentsCount ?? 0), postComments.length);
      const shownRepostsCount = shownResharesCount(post);
      // Fullscreen: same top safe inset for photos + reels; back overlays media.
      const statusSafeTop = Math.max(modalTopInset, insets.top, 0);
      const mediaContentH = Math.max(1, pageH - statusSafeTop);
      const mediaFrameStyle = {
        position: "absolute" as const,
        left: 0,
        right: 0,
        top: statusSafeTop,
        bottom: 0
      };
      const overlayTouchReserve = Math.max(176, insets.bottom + 156);
      const mediaTapStyle = {
        position: "absolute" as const,
        left: 0,
        right: 0,
        top: statusSafeTop,
        bottom: overlayTouchReserve
      };

      return (
        <View style={[styles.reelPage, { height: pageH, width: reelContentWidth, backgroundColor: "#000" }]}>
          {statusSafeTop > 0 ? (
            <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: statusSafeTop, backgroundColor: "#000" }} />
          ) : null}
          {post.videoUrl ? (
            <>
              <View style={mediaFrameStyle} pointerEvents="none">
                {mountVideo ? (
                  <View style={StyleSheet.absoluteFillObject} pointerEvents="none">
                    <ContainedAppVideo
                      ref={(r) => {
                        reelVideoHandlesRef.current[post.id] = r;
                      }}
                      uri={post.videoUrl}
                      hlsUrl={post.hlsUrl}
                      playbackUrl={post.playbackUrl}
                      shouldPlay={shouldPlayVideo}
                      preloadOnly={!isActiveVideo}
                      playbackKey={`rv-${viewerSession}-${post.id}-s`}
                      containerWidth={reelContentWidth}
                      containerHeight={mediaContentH}
                      fit="cover"
                      posterUri={reelPoster || undefined}
                      isLooping
                      isMuted={isReelMuted || !isActiveVideo}
                      telemetryPostId={post.id}
                      onStatusUpdate={(status) => onReelStatusUpdate(post.id, status)}
                    />
                  </View>
                ) : reelPoster ? (
                  <Image source={{ uri: reelPoster }} style={styles.reelVideoFull} resizeMode="cover" />
                ) : (
                  <View style={[styles.reelVideoFull, { backgroundColor: "#000" }]} />
                )}
                {reelUserPaused && isActiveVideo ? (
                  <View style={styles.reelPauseOverlay} pointerEvents="none">
                    <Ionicons name="volume-mute" size={24} color="#fff" style={styles.reelPauseMuteIcon} />
                    <Ionicons name="play" size={48} color="#fff" />
                  </View>
                ) : null}
              </View>
              <Pressable style={mediaTapStyle} onPress={() => onReelSurfaceTap(post)} />
            </>
          ) : isCarousel ? (
            <ScrollView
              horizontal
              pagingEnabled
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              style={{
                width: reelContentWidth,
                height: Math.max(1, mediaContentH - overlayTouchReserve),
                position: "absolute",
                left: 0,
                right: 0,
                top: statusSafeTop
              }}
              contentContainerStyle={{ width: reelContentWidth * gallery.length }}
              onScroll={(e) => {
                const w = e.nativeEvent.layoutMeasurement.width || reelContentWidth;
                if (w <= 0) return;
                const page = carouselIndexFromOffset(e.nativeEvent.contentOffset.x, w, gallery.length - 1);
                setCarouselPageByPostId((prev) => (prev[post.id] === page ? prev : { ...prev, [post.id]: page }));
              }}
              scrollEventThrottle={16}
            >
              {gallery.map((uri, i) => (
                <Pressable
                  key={`profile-reel-carousel-${post.id}-${i}`}
                  style={{ width: reelContentWidth, height: mediaContentH, backgroundColor: "#000", alignItems: "center", justifyContent: "center" }}
                  onPress={() => onReelSurfaceTap(post)}
                >
                  {isVideoMediaUrl(uri) ? (
                    <ContainedAppVideo
                      uri={uri}
                      shouldPlay={shouldPlayVideo && carouselPage === i}
                      isMuted
                      containerWidth={reelContentWidth}
                      containerHeight={mediaContentH}
                      fit="cover"
                      isLooping
                      useNativeControls={false}
                    />
                  ) : (
                    <Image source={{ uri }} style={{ width: reelContentWidth, height: mediaContentH }} resizeMode="cover" />
                  )}
                </Pressable>
              ))}
            </ScrollView>
          ) : reelPoster ? (
            <>
              <View style={mediaFrameStyle} pointerEvents="none">
                <Image source={{ uri: reelPoster }} style={styles.reelVideoFull} resizeMode="cover" />
              </View>
              <Pressable style={mediaTapStyle} onPress={() => onReelSurfaceTap(post)} />
            </>
          ) : (
            <>
              <View style={mediaFrameStyle} pointerEvents="none">
                <View style={[styles.reelVideoFull, { backgroundColor: "#000" }]} />
              </View>
              <Pressable style={mediaTapStyle} onPress={() => onReelSurfaceTap(post)} />
            </>
          )}
          {isCarousel ? (
            <View style={[styles.carouselDotsWrap, { bottom: Math.max(reelBottomInset + 92, 112) }]} pointerEvents="none">
              {gallery.map((_, dotIndex) => (
                <View
                  key={`carousel-dot-${post.id}-${dotIndex}`}
                  style={[styles.carouselDot, dotIndex === carouselPage ? styles.carouselDotActive : null]}
                />
              ))}
            </View>
          ) : null}
          {creativeTint ? <View style={[styles.reelCreativeFilterLayer, { backgroundColor: creativeTint }]} pointerEvents="none" /> : null}
          {Array.isArray(creativeMeta.stickers) && creativeMeta.stickers.length > 0 ? (
            <View style={mediaFrameStyle} pointerEvents="none">
              <StoryTextOverlay meta={{ stickers: creativeMeta.stickers }} />
            </View>
          ) : null}
          {reelOverlayText ? (
            <View style={styles.reelCreativeTextWrap} pointerEvents="none">
              <Text style={[styles.reelCreativeText, { color: creativeTextColor }]} numberOfLines={2}>
                {reelOverlayText}
              </Text>
            </View>
          ) : null}
          <LinearGradient colors={["transparent", "rgba(0,0,0,0.45)", "rgba(0,0,0,0.92)"]} locations={[0.25, 0.55, 1]} style={styles.reelGradient} pointerEvents="none" />
          <ReelLikeBurst postId={post.id} trigger={reelLikeBurstByPostId[post.id] || 0} seenRef={reelLikeBurstSeenRef} />
          <View style={[styles.reelOverlayWrap, { paddingBottom: Math.max(18, reelBottomInset + 14) }]} pointerEvents="box-none">
            <View style={styles.reelLeftMeta} pointerEvents="auto">
              {(() => {
                const resharers = latestResharersForDisplay(post).map((r) => ({
                  ...r,
                  fullName: displayPersonName(r.fullName)
                }));
                if (!resharers.length) return null;
                return (
                  <RepostAttribution
                    variant="reel"
                    people={resharers}
                    actionLabel={t("repostedAction")}
                    onPress={() => openReposterProfile(post, resharers[0])}
                    onPressPerson={(person) => openReposterProfile(post, person)}
                  />
                );
              })()}
              <View style={styles.reelUserFollowRow}>
                <View style={styles.reelAuthorTap}>
                  <StoryRingAvatar
                    uri={postAuthorAvatarUri(post, user)}
                    name={post.userName}
                    userId={post.userId}
                    userName={post.userName}
                    size={44}
                    onPressFallback={() => openPostAuthorProfile(post)}
                    accessibilityLabel={reelDisplayName}
                  />
                  <Pressable
                    onPress={() => openPostAuthorProfile(post)}
                    hitSlop={12}
                    accessibilityRole="button"
                    accessibilityLabel={`${reelDisplayName} profile`}
                    style={styles.reelUserNamePress}
                  >
                    <Text style={styles.reelUserName} numberOfLines={1}>
                      {reelDisplayName}
                    </Text>
                  </Pressable>
                </View>
              </View>
              {showMusicRow ? (
                <View style={styles.reelMusicRow}>
                  <Ionicons name="musical-notes" size={14} color="rgba(255,255,255,0.95)" />
                  <Text style={styles.reelMusicText} numberOfLines={1}>
                    {musicLabel}
                  </Text>
                </View>
              ) : null}
              {reelCaptionText ? (
                <Text style={styles.reelCaptionDark} numberOfLines={3}>
                  {reelCaptionText}
                </Text>
              ) : null}
            </View>
            <View style={styles.reelActionsCol} pointerEvents="auto">
              <View style={styles.reelActionItem}>
                <Pressable
                  onPress={() => {
                    if (!post.viewerHasLiked) triggerReelLikeBurst(post.id);
                    void togglePostLike(post);
                  }}
                  disabled={!!likeBusyByPostId[post.id]}
                  hitSlop={8}
                >
                  <Ionicons
                    name={post.viewerHasLiked ? "heart" : "heart-outline"}
                    size={REEL_ACTION_ICON_LIKE}
                    color={post.viewerHasLiked ? APP_LIME : REEL_LIKE_COLOR}
                  />
                </Pressable>
                <Text style={[styles.reelActionCount, post.viewerHasLiked ? styles.reelActionCountLiked : null]}>
                  {post.likesCount}
                </Text>
              </View>
              <Pressable style={styles.reelActionItem} onPress={() => openCommentsForPost(post)}>
                <Ionicons name="chatbubble-outline" size={REEL_ACTION_ICON} color="#fff" />
                <Text style={styles.reelActionCount}>{shownCommentsCount}</Text>
              </Pressable>
              <Pressable style={styles.reelActionItem} onPress={() => setShareTargetPost(post)}>
                <Ionicons name="paper-plane-outline" size={REEL_ACTION_ICON} color="#fff" />
              </Pressable>
              <Pressable
                style={styles.reelActionItem}
                onPress={() => setRepostTargetPost(post)}
                accessibilityRole="button"
                accessibilityLabel={post.viewerHasReshared ? t("removeRepost") : t("repost")}
              >
                <Ionicons
                  name={post.viewerHasReshared ? "repeat" : "repeat-outline"}
                  size={REEL_ACTION_ICON}
                  color={post.viewerHasReshared ? APP_LIME : "#fff"}
                />
                <Text style={[styles.reelActionCount, post.viewerHasReshared ? styles.reelActionCountLiked : null]}>
                  {shownRepostsCount}
                </Text>
              </Pressable>
              <Pressable style={styles.reelActionItem} onPress={() => setOptionsPost(post)}>
                <Ionicons name="ellipsis-horizontal" size={REEL_ACTION_ICON} color="#fff" />
              </Pressable>
              {showVolumeControl ? (
                <Pressable style={styles.reelActionItem} onPress={() => setIsReelMuted((v) => !v)}>
                  <Ionicons name={isReelMuted ? "volume-mute-outline" : "volume-high-outline"} size={REEL_ACTION_ICON} color="#fff" />
                </Pressable>
              ) : null}
              {thumbUri ? (
                <Image source={{ uri: thumbUri }} style={styles.reelDiscThumb} />
              ) : (
                <View style={[styles.reelDiscThumb, styles.reelDiscThumbPlaceholder]} />
              )}
            </View>
          </View>
          {post.videoUrl ? (
            <View style={styles.reelSeekWrap} pointerEvents="auto">
              <LiveReelSeekBar
                postId={post.id}
                onSeekVideo={(ratio) => {
                  void reelVideoHandlesRef.current[post.id]?.seekToRatio(ratio);
                }}
              />
            </View>
          ) : null}
        </View>
      );
    },
    [
      commentsByPost,
      displayFeedCopy,
      displayPersonName,
      displayPostCaption,
      insets.bottom,
      insets.top,
      isReelMuted,
      reelUserPaused,
      likeBusyByPostId,
      onReelStatusUpdate,
      onReelSurfaceTap,
      openCommentsForPost,
      openPostAuthorProfile,
      openReposterProfile,
      effectivePlayingId,
      viewerSession,
      reelLikeBurstByPostId,
      setRepostTargetPost,
      carouselPageByPostId,
      setShareTargetPost,
      language,
      t,
      togglePostLike,
      triggerReelLikeBurst,
      user,
      viewerPosts,
      reelBottomInset,
      modalTopInset,
      viewerPageH,
      viewerPageW
    ]
  );

  const safeInitialIndex =
    visible && viewerPosts.length > 0 ? Math.max(0, Math.min(initialIndex, viewerPosts.length - 1)) : 0;
  const activePlayingPost = viewerPosts.find((p) => p.id === effectivePlayingId);

  const snapViewerToOpenIndex = useCallback(() => {
    if (viewerPageH <= 0) return;
    reelViewerListRef.current?.scrollToOffset({
      offset: Math.max(0, safeInitialIndex) * viewerPageH,
      animated: false
    });
  }, [safeInitialIndex, viewerPageH]);

  useEffect(() => {
    if (!visible || viewerPageH <= 0) return;
    const snap = () => {
      reelViewerListRef.current?.scrollToOffset({
        offset: Math.max(0, safeInitialIndex) * viewerPageH,
        animated: false
      });
    };
    snap();
    const t1 = setTimeout(snap, 32);
    const ready = setTimeout(() => {
      snap();
      if (!viewerSurfaceReadyRef.current) {
        viewerSurfaceReadyRef.current = true;
        setViewerSurfaceReady(true);
      }
    }, 80);
    return () => {
      clearTimeout(t1);
      clearTimeout(ready);
    };
  }, [safeInitialIndex, visible, viewerPageH, viewerSession]);

  if (!visible) return null;

  return (
    <>
      <Modal
        visible={visible}
        animationType="none"
        presentationStyle="fullScreen"
        statusBarTranslucent
        onShow={() => {
          armModalPlayer();
          snapViewerToOpenIndex();
        }}
        onRequestClose={requestClose}
      >
        <View
          style={{ flex: 1, backgroundColor: APP_DARK_BG, overflow: "hidden" }}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            if (!(width > 0 && height > 0)) return;
            setViewerViewport((prev) => {
              if (Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1) return prev;
              return { width, height };
            });
          }}
        >
          <View style={[styles.reelViewerTopChrome, { paddingTop: modalTopInset, zIndex: 6 }]} pointerEvents="box-none">
            <Pressable onPress={requestClose} hitSlop={14} style={styles.reelViewerBackBtn} accessibilityRole="button" accessibilityLabel="Go back">
              <Ionicons name="arrow-back-outline" size={28} color="#fff" />
            </Pressable>
          </View>
          {reelMuteFeedback &&
          !reelUserPaused &&
          activePlayingPost &&
          postShowsVolumeControl(activePlayingPost) ? (
            <View style={styles.reelMuteFeedbackLayer} pointerEvents="none">
              <View style={styles.reelMuteFeedbackBubble}>
                <Ionicons name={reelMuteFeedback === "muted" ? "volume-mute" : "volume-high"} size={44} color="#fff" />
              </View>
            </View>
          ) : null}
          {viewerPosts.length > 0 && viewerPageH > 0 ? (
            <FlatList
              key={`profile-reel-viewer-${viewerSession}`}
              ref={(r) => {
                reelViewerListRef.current = r;
              }}
              style={{ flex: 1 }}
              data={viewerPosts}
              keyExtractor={(item, index) => `profile-reel-viewer-${item.feedEntryKey || item.id}-${index}`}
              renderItem={renderReelPage}
              pagingEnabled
              showsVerticalScrollIndicator={false}
              snapToInterval={viewerPageH}
              snapToAlignment="start"
              decelerationRate="fast"
              disableIntervalMomentum
              initialScrollIndex={
                safeInitialIndex > 0 && safeInitialIndex < viewerPosts.length ? safeInitialIndex : undefined
              }
              contentOffset={
                Platform.OS === "ios" && safeInitialIndex > 0
                  ? { x: 0, y: safeInitialIndex * viewerPageH }
                  : undefined
              }
              getItemLayout={(_data, idx) => ({
                length: viewerPageH,
                offset: viewerPageH * idx,
                index: idx
              })}
              onLayout={() => {
                snapViewerToOpenIndex();
              }}
              onViewableItemsChanged={onViewableItemsChangedRef.current}
              viewabilityConfig={viewabilityConfig}
              scrollEventThrottle={16}
              onScroll={(e) => onReelViewerMomentumEnd(e.nativeEvent.contentOffset.y)}
              onMomentumScrollEnd={(e) => onReelViewerMomentumEnd(e.nativeEvent.contentOffset.y)}
              onScrollToIndexFailed={(info) => {
                reelViewerListRef.current?.scrollToOffset({
                  offset: viewerPageH * info.index,
                  animated: false
                });
              }}
              extraData={`${viewerSession}-${effectivePlayingId}-${reelUserPaused}-${isReelMuted}-${viewerPosts
                .map((p) => `${p.id}:${p.viewerHasLiked ? 1 : 0}:${p.likesCount}`)
                .join(",")}`}
              initialNumToRender={Math.min(viewerPosts.length, 3)}
              maxToRenderPerBatch={2}
              windowSize={3}
              removeClippedSubviews={false}
            />
          ) : null}
        </View>
      </Modal>

      <Modal visible={!!activeCommentsPost} transparent animationType="fade" onRequestClose={() => setActiveCommentsPost(null)}>
        <View style={styles.commentsSheetRoot}>
          <Pressable style={styles.commentsSheetBackdrop} onPress={() => setActiveCommentsPost(null)} />
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={[styles.commentsSheetContainer, { height: Math.round(windowHeight * 0.5) }]}
          >
            <View style={[styles.commentsSheetPanel, { paddingBottom: Math.max(insets.bottom, 10) }]}>
              <View style={styles.commentsSheetHandle} />
              <View style={styles.commentsSheetHeader}>
                <Pressable onPress={() => setActiveCommentsPost(null)} hitSlop={12}>
                  <Ionicons name="chevron-down" size={28} color="#C9FF35" />
                </Pressable>
                <Text style={styles.commentsTitle}>{t("comments")}</Text>
                <View style={{ width: 28 }} />
              </View>
              {commentsLoading ? (
                <ActivityIndicator color="#C9FF35" style={{ marginTop: 24 }} />
              ) : (
                <ScrollView style={styles.commentsListScroll} contentContainerStyle={{ paddingBottom: 12 }}>
                  {(activeCommentsPost ? commentsByPost[activeCommentsPost.id] ?? [] : []).length === 0 ? (
                    <Text style={styles.noCommentsText}>{t("noCommentsYet")}</Text>
                  ) : (
                    (activeCommentsPost ? commentsByPost[activeCommentsPost.id] ?? [] : []).map((c) => (
                      <View key={c.id} style={styles.commentRowInsta}>
                        <UserAvatar uri={c.avatarUrl} name={c.user} size={32} borderRadius={16} fallbackBackgroundColor="#3f3f46" initialsColor="#fafafa" />
                        <View style={styles.commentBodyInsta}>
                          <View style={styles.commentTopLine}>
                            <Text style={styles.commentUserName} numberOfLines={1}>
                              {displayPersonName(c.user)}
                            </Text>
                            {commentAgeLabel(c.createdAt) ? <Text style={styles.commentTimeText}>{commentAgeLabel(c.createdAt)}</Text> : null}
                          </View>
                          <Text style={styles.commentTextInsta}>{c.text}</Text>
                          <View style={styles.commentReplyRow}>
                            <Pressable
                              hitSlop={6}
                              onPress={() => {
                                const handle = String(c.user || "").replace(/^@/, "");
                                setCommentDraft((prev) => (prev.trim() ? prev : `@${handle} `));
                              }}
                              style={styles.commentReplyBtn}
                            >
                              <Text style={styles.commentReplyText}>Reply</Text>
                            </Pressable>
                            {String(c.user || "").trim().toLowerCase() === String(user?.fullName || user?.username || "").trim().toLowerCase() ? (
                              <Pressable hitSlop={6} style={styles.commentReplyBtn}>
                                <Text style={styles.commentDeleteText}>Delete</Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                        <View style={styles.commentRightActions}>
                          <Pressable hitSlop={6} style={styles.commentActionPill}>
                            <Ionicons name="heart-outline" size={18} color="#9ca3af" />
                            <Text style={styles.commentActionCount}>{c.likes ?? 0}</Text>
                          </Pressable>
                          <Pressable hitSlop={6} style={styles.commentActionPill}>
                            <Ionicons name="chatbubble-ellipses-outline" size={17} color="#9ca3af" />
                          </Pressable>
                        </View>
                      </View>
                    ))
                  )}
                </ScrollView>
              )}
              <View style={styles.commentComposerWrap}>
                <CommentComposerBar
                  value={commentDraft}
                  onChangeText={setCommentDraft}
                  onSubmit={() => void submitComment()}
                  placeholder={commentPlaceholderForPost(activeCommentsPost, null, t)}
                  avatarUri={user?.avatarUrl}
                  avatarName={user?.fullName || "You"}
                  submitting={commentSubmitting}
                />
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <PostOptionsSheet
        visible={!!optionsPost}
        post={optionsPost}
        onClose={() => setOptionsPost(null)}
        isOwnPost={!!optionsPost && viewerOwnsPost(optionsPost, user ? { id: user.id, fullName: user.fullName } : null)}
        isSaved={!!optionsPost?.viewerHasSaved}
        saveBusy={!!optionsPost && !!saveBusyByPostId[optionsPost.id]}
        onToggleSave={optionsPost ? () => togglePostSave(optionsPost) : undefined}
        onCopyLink={optionsPost ? () => void onCopyPostLink(optionsPost) : undefined}
        onNotInterested={optionsPost ? () => onNotInterestedInPost(optionsPost) : undefined}
        onReport={() => {
          if (optionsPost) onReportPost(optionsPost);
        }}
        onDelete={
          optionsPost && canDeleteOwnPosts && viewerOwnsPost(optionsPost, user ? { id: user.id, fullName: user.fullName } : null)
            ? () => confirmDeletePost(optionsPost)
            : undefined
        }
      />

      <PostReportSheet
        visible={!!reportTargetPost}
        post={reportTargetPost}
        onClose={() => setReportTargetPost(null)}
      />

      <PostShareSheet
        visible={!!shareTargetPost}
        post={shareTargetPost}
        onClose={() => setShareTargetPost(null)}
        followingPeers={followingPeers}
        onAddToStory={onAddToStory}
      />

      <PostRepostSheet
        visible={!!repostTargetPost}
        post={repostTargetPost}
        onClose={() => setRepostTargetPost(null)}
        onRepostChange={applyRepostState}
      />
    </>
  );
}

const styles = StyleSheet.create({
  reelPage: { backgroundColor: APP_DARK_BG, overflow: "hidden" },
  reelViewerTopChrome: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    zIndex: 20,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 4,
    paddingRight: 12,
    paddingBottom: 6
  },
  reelViewerBackBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.35)"
  },
  reelVideoFull: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%" },
  reelGradient: { position: "absolute", left: 0, right: 0, bottom: 0, height: 280, zIndex: 1 },
  reelLikeBurstLayer: { ...StyleSheet.absoluteFillObject, zIndex: 3, overflow: "hidden" },
  reelCreativeFilterLayer: { ...StyleSheet.absoluteFillObject, zIndex: 1.5 },
  reelCreativeTextWrap: { position: "absolute", top: "17%", left: 14, right: 14, zIndex: 1.7, alignItems: "center" },
  reelCreativeText: { maxWidth: "90%", fontSize: 20, fontWeight: "900", textAlign: "center" },
  reelMuteFeedbackLayer: { ...StyleSheet.absoluteFillObject, justifyContent: "center", alignItems: "center", zIndex: 14 },
  reelMuteFeedbackBubble: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: "rgba(0,0,0,0.58)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)"
  },
  reelPauseOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.28)",
    zIndex: 6
  },
  reelPauseMuteIcon: {
    marginBottom: 16,
    opacity: 0.95
  },
  reelOverlayWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
    elevation: 20,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingLeft: 14,
    paddingRight: 10,
    paddingTop: 28
  },
  reelLeftMeta: { flex: 1, marginRight: 6, maxWidth: "74%", paddingBottom: 2 },
  reelRepostMeta: { color: "rgba(255,255,255,0.72)", fontSize: 12, fontWeight: "700", marginBottom: 8 },
  reelUserFollowRow: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "nowrap", minWidth: 0 },
  reelAuthorTap: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 },
  reelAvatarCircle: { borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", borderRadius: 22, overflow: "hidden" },
  reelUserName: { flex: 1, minWidth: 0, color: "#C9FF35", fontWeight: "800", fontSize: 16 },
  reelUserNamePress: { flex: 1, minWidth: 44, minHeight: 44, justifyContent: "center" },
  reelMusicRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12 },
  reelMusicText: { color: "rgba(255,255,255,0.95)", fontSize: 13, fontWeight: "600", flex: 1 },
  reelCaptionDark: { color: "rgba(255,255,255,0.96)", fontSize: 14, fontWeight: "600", marginTop: 10, lineHeight: 20 },
  reelActionsCol: { alignItems: "center", gap: 14, paddingBottom: 2, width: 44 },
  reelActionItem: { alignItems: "center", gap: 4 },
  reelActionCount: { color: "#fff", fontSize: 11, fontWeight: "700" },
  reelActionCountLiked: { color: "#C9FF35" },
  reelDiscThumb: { width: 38, height: 38, borderRadius: 10, borderWidth: 2, borderColor: "rgba(255,255,255,0.95)", marginTop: 4, backgroundColor: "#2a2a2a" },
  reelDiscThumbPlaceholder: { alignItems: "center", justifyContent: "center" },
  reelSeekWrap: { position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 12 },
  reelSeekTrack: { width: "100%", height: 5, backgroundColor: "rgba(0,0,0,0.42)", overflow: "hidden" },
  reelSeekFill: { height: "100%", backgroundColor: "#C9FF35" },
  carouselDotsWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    zIndex: 9,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6
  },
  carouselDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "rgba(255,255,255,0.5)"
  },
  carouselDotActive: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: APP_LIME
  },
  commentsSheetRoot: { flex: 1, justifyContent: "flex-end" },
  commentsSheetBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.45)" },
  commentsSheetContainer: { justifyContent: "flex-end" },
  commentsSheetPanel: { backgroundColor: "#111827", borderTopLeftRadius: 16, borderTopRightRadius: 16, flex: 1 },
  commentsSheetHandle: { alignSelf: "center", width: 42, height: 4, borderRadius: 2, backgroundColor: "#4b5563", marginTop: 8 },
  commentsSheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10 },
  commentsTitle: { color: "#fff", fontWeight: "800", fontSize: 16 },
  commentsListScroll: { flex: 1, paddingHorizontal: 16 },
  noCommentsText: { color: "#9ca3af", textAlign: "center", marginTop: 24 },
  commentRowInsta: { flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 14 },
  commentBodyInsta: { flex: 1 },
  commentTopLine: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "nowrap" },
  commentUserName: { color: "#fafafa", fontSize: 13, fontWeight: "800", flexGrow: 1, flexShrink: 1, minWidth: 0 },
  commentTimeText: { color: "#a1a1aa", fontSize: 12, fontWeight: "600", flexShrink: 0 },
  commentTextInsta: { color: "#e5e7eb", marginTop: 2, lineHeight: 18 },
  commentReplyRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 4 },
  commentReplyBtn: { alignSelf: "flex-start", marginTop: 2 },
  commentReplyText: { color: "#a1a1aa", fontSize: 12, fontWeight: "700" },
  commentDeleteText: { color: "#f87171", fontSize: 12, fontWeight: "700" },
  commentRightActions: { alignItems: "flex-end", gap: 8, paddingTop: 2 },
  commentActionPill: { flexDirection: "row", alignItems: "center", gap: 4 },
  commentActionCount: { color: "#9ca3af", fontSize: 12, fontWeight: "700" },
  commentComposerWrap: { paddingHorizontal: 16 },
  reelOptionsModalRoot: { flex: 1, justifyContent: "flex-end" },
  reelOptionsDimTap: { backgroundColor: "rgba(0,0,0,0.45)" },
  reelOptionsSheet: { backgroundColor: "#111827", borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingHorizontal: 16, paddingTop: 8 },
  shareHandle: { alignSelf: "center", width: 42, height: 4, borderRadius: 2, backgroundColor: "#4b5563", marginBottom: 10 },
  reelOptionsTitle: { color: "#fff", fontWeight: "800", fontSize: 16, marginBottom: 8 },
  reelOptionRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  reelOptionIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#1f2937", alignItems: "center", justifyContent: "center" },
  reelOptionTextCol: { flex: 1 },
  reelOptionTitle: { color: "#fff", fontWeight: "800", fontSize: 15 },
  reelOptionTitleDanger: { color: "#ff6b6b" },
  reelOptionSub: { color: "#9ca3af", marginTop: 2, fontSize: 12 }
});
