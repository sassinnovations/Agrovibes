import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  FlatList,
  Image,
  InteractionManager,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ViewStyle,
  type ImageStyle,
  type ViewToken
} from "react-native";
import { Audio, InterruptionModeAndroid, InterruptionModeIOS } from "expo-av";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useIsFocused } from "@react-navigation/native";
import { useAppIsActive } from "../hooks/useAppIsActive";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  navigateToHome,
  navigateToMyProfile,
  navigateToPublicProfile,
  navigateToSchemes,
  navigationRef
} from "../navigation/navigationRef";
import { stripLegacyCloudinaryUrl, isVideoMediaUrl } from "../utils/mediaUrls";
import { takePendingJoinLive, subscribeJoinLive } from "../navigation/liveJoinBridge";
import {
  clearReturnToNotifications,
  consumeReturnToNotifications,
  subscribeOpenSharedPostsViewer,
  takePendingSharedPostViewer
} from "../navigation/sharedPostViewerBridge";
import { requestCloseNotificationSheet, requestOpenNotificationSheet, suppressNotificationSheet } from "../navigation/notificationSheetBridge";
import {
  publishActiveStories,
  setStoryViewedIds,
  markStoryIdsViewed,
  getStoriesForUser,
  subscribeOpenUserStories,
  takePendingOpenUserStories,
  type OpenUserStoriesRequest
} from "../navigation/storyActivityBridge";
import { subscribeFeedPlaybackSuspended } from "../navigation/feedPlaybackBridge";
import { onStoryViewed } from "../services/socketChat";
import {
  registerHomeReelImmersiveExit,
  setHomeReelImmersiveActive
} from "../navigation/homeReelImmersiveBridge";
import { videoPlaybackUrl, videoPlaybackSources, nextVideoErrorAction, normalizeVideoPlaybackUri } from "../utils/videoPlaybackUrl";
import { buildPostShareLink } from "../utils/postShare";
import { AppTopBar, useModalTopChromeInset } from "../components/AppTopBar";
import { HomeProviderBanners } from "../components/home/HomeProviderBanners";
import { PostShareSheet } from "../components/PostShareSheet";
import { PostRepostSheet } from "../components/PostRepostSheet";
import { PostOptionsSheet } from "../components/PostOptionsSheet";
import { PostReportSheet } from "../components/PostReportSheet";
import { RepostAttribution } from "../components/RepostAttribution";
import { UserAvatar } from "../components/UserAvatar";
import { StoryRingAvatar } from "../components/StoryRingAvatar";
import { CommentComposerBar, commentPlaceholderForPost } from "../components/CommentComposerBar";
import { LiveReelSeekBar } from "../components/LiveReelSeekBar";
import { getReelProgress, pruneReelProgress, setReelProgress } from "../utils/reelProgressStore";
import { AppVideo, type AppVideoHandle } from "../components/AppVideo";
import { ContainedAppVideo, type ContainedAppVideoHandle } from "../components/ContainedAppVideo";
import type { AppPlaybackStatus } from "../utils/videoPlaybackStatus";
import { PostsReelViewerModal } from "../components/PostsReelViewerModal";
import { StoryTextOverlay } from "../components/StoryTextOverlay";
import { ReelStoryComposerModal } from "../components/ReelStoryComposerModal";
import { ForwardMessageModal } from "./messaging/ForwardMessageModal";
import { buildStoryForwardDmBody } from "./messaging/dmMessageFormats";
import { DeactivatedContentPlaceholder, DeactivatedChromeWrap, useIsAccountDeactivated } from "../components/DeactivatedAccountGate";
import { useAuth } from "../auth/AuthContext";
import {
  createHomeStory,
  deleteHomeStory,
  markHomeStoryViewed,
  fetchHomeStoryViewers,
  replyToHomeStory,
  likeHomeStory,
  unlikeHomeStory,
  type StoryCreativeMeta,
  createHomePostComment,
  deleteHomePost,
  deleteHomePostComment,
  fetchHomePostComments,
  fetchHomePostLikes,
  fetchHomePosts,
  fetchHomePostsPage,
  fetchRepostFeed,
  HOME_FEED_PAGE_SIZE,
  fetchSocialNotifications,
  type HomePostLiker,
  fetchHomeStories,
  fetchHomeStoriesForUser,
  fetchActiveHomeStories,
  fetchRelationships,
  fetchSocialNetwork,
  fetchUsers,
  fetchMutualConnections,
  HomePost,
  HomeStory,
  type StoryViewer,
  type ScheduledLive,
  likeHomePost,
  saveHomePost,
  sendFollowRequest,
  unfollowUser,
  blockUser,
  unlikeHomePost,
  unsaveHomePost,
  unblockUser,
  type MutualConnectionInfo,
  type UserSearchRecord
} from "../services/api";
import {
  addLocalCommentForPost,
  appendLocalEngagementNotification,
  getLocalCommentsForPost,
  removeLocalCommentForPost,
  getLocalLikeStateForPosts,
  getLikersFromLocalEngagementForPost,
  getLikersFromLocalLikeMap,
  setLocalPostLikedByIdentity,
  type PostLiker
} from "../social/localEngagementStore";
import {
  getLocalFollowNetworkByIdentity,
  getLocalRelationshipMapByNames,
  removeLocalFollowByIdentity,
  sendLocalFollowRequestByIdentity,
  upsertLocalAcceptedFollowByIdentity
} from "../social/localFollowStore";
import {
  clearHomeFeedCache,
  mergeHomeFeedPreservingOrder,
  mergeRepostFeedItems,
  shownResharesCount,
  latestResharersForDisplay,
  readHomeFeedCache,
  reconcileHomeFeedWithFirstPage,
  removePostFromHomeFeedCache,
  writeHomeFeedCache
} from "../social/homeFeedCache";
import { emitPostDeleted, subscribePostDeleted } from "../navigation/postDeletedBridge";
import {
  filterPostsByBlockedUsers,
  forgetBlockedUser,
  isUserBlocked,
  loadBlockedUsers,
  peekCachedBlockedUsers,
  rememberBlockedUser,
  subscribeBlockedUsersChanged
} from "../social/blockedUsers";
import type { BlockedUser } from "../services/api";
import { confirmAction } from "../utils/confirmAction";
import { prefetchPostMedia, prefetchUpcomingPosts } from "../utils/feedMediaPrefetch";
import { FeedImage } from "../components/FeedImage";
import type { CreateType } from "../components/CreateModal";
import { LiveHomeSection, buildLiveFeed, findJoinableLivePost, isLivePost } from "./live/LiveHomeSection";
import { LiveStoryRing, LiveStreamViewerModal } from "./live/LiveStreamViewerModal";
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
import { APP_DARK_BG, APP_LIME } from "../theme/appColors";
import { reelGridStillUri, postHasAttachedMusic, postShowsVolumeControl } from "../utils/reelGrid";
import { dedupePostsById } from "../utils/reelViewerFeed";
import { isOversizedFeedVideo, readVideoSizeFromPlaybackStatus } from "../utils/feedVideoLimits";

export type OpenCreateOptions = {
  liveTopic?: string;
  scheduledLiveId?: number;
  autoStartLive?: boolean;
};

function localEngagementPostPreview(post: HomePost) {
  return {
    postThumbnailUrl: post.thumbnailUrl || null,
    postImageUrl: post.imageUrl || post.imageUrls?.[0] || null,
    postVideoUrl: post.videoUrl || null
  };
}

interface HomeScreenProps {
  refreshToken?: number;
  onOpenCreate?: (type?: CreateType, options?: OpenCreateOptions) => void;
  /** Returns at most once per successful create: API post to merge into the feed after refetch (read clears the slot). */
  takePendingFeedPost?: () => HomePost | undefined;
}

const postTints = ["#8a5b00", APP_LIME, "#8b3a62", "#105f75"];
const REEL_DOUBLE_TAP_MS = 420;
const REEL_SINGLE_TAP_DELAY_MS = 500;

const HOME_TOP_TABS_ALL = ["Feed", "Friends", "live", "schemes"] as const;
const HOME_VISIBLE_TABS = ["Feed", "Friends", "schemes"] as const;
type HomeTopTab = (typeof HOME_TOP_TABS_ALL)[number];
const likeActiveColor = APP_LIME;
const REEL_LIKE_COLOR = "#ffffff";
const REEL_ACTION_ICON = 22;
const REEL_ACTION_ICON_LIKE = 24;
const STORY_FALLBACK_BG = "#e5e7eb";
const STORY_FALLBACK_INITIAL = APP_LIME;

function isReelPost(post: HomePost) {
  return /^\[REEL\]/i.test(String(post.caption || "").trim());
}

function isFullScreenReelItem(post: HomePost) {
  return !!(post.videoUrl && isReelPost(post));
}

function postHasViewableMedia(post: HomePost) {
  return !!(post.videoUrl || postImageGallery(post).length);
}

function mapApiLikerToPostLiker(row: HomePostLiker): PostLiker | null {
  const userId = Number(row.userId);
  if (!Number.isFinite(userId) || userId <= 0) return null;
  const username = String(row.username || "")
    .trim()
    .replace(/^@+/, "");
  const fullName = String(row.fullName || "").trim();
  const userName = username || fullName || `User ${userId}`;
  return {
    userId,
    userName,
    avatarUrl: row.avatarUrl || undefined
  };
}

function viewerAsPostLiker(user: {
  id?: number;
  fullName?: string;
  username?: string;
  avatarUrl?: string;
}): PostLiker | null {
  const userId = Number(user.id);
  if (!Number.isFinite(userId) || userId <= 0) return null;
  const username = String(user.username || "")
    .trim()
    .replace(/^@+/, "");
  const fullName = String(user.fullName || "").trim();
  return {
    userId,
    userName: username || fullName || "You",
    avatarUrl: user.avatarUrl || undefined
  };
}

function localLikeViewerIdentity(user: {
  id?: number;
  fullName?: string;
  username?: string;
  email?: string;
}) {
  return {
    name: user.fullName || user.username || "You",
    key: user.username || user.email || "",
    userId: user.id
  };
}

function postCreatedMs(post: HomePost): number {
  const raw = (post.repost?.repostedAt || post.createdAt) as string | number | Date | undefined;
  if (raw == null) return 0;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const t = Date.parse(String(raw));
  return Number.isFinite(t) ? t : 0;
}

const FRESH_POST_PRIORITY_MS = 30 * 60 * 1000;

function seededPostScore(post: HomePost, seed: number): number {
  const input = `${seed}:${post.id}:${postCreatedMs(post)}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * The viewer's own most-recent post is always pinned first on a fresh shuffle.
 * Other fresh posts/reels stay next so newly published content is immediately visible.
 * Older content is shuffled once per pull-to-refresh so the feed does not jump mid-scroll.
 */
function orderPostsForFeed(list: HomePost[], seed: number, nowMs: number, viewerUserId?: number): HomePost[] {
  let pinned: HomePost | undefined;
  const fresh: HomePost[] = [];
  const rest: HomePost[] = [];

  for (const post of list) {
    const created = postCreatedMs(post);
    if (
      viewerUserId &&
      Number(post.userId) === viewerUserId &&
      (!pinned || postCreatedMs(post) > postCreatedMs(pinned))
    ) {
      if (pinned) {
        (postCreatedMs(pinned) > 0 && nowMs - postCreatedMs(pinned) <= FRESH_POST_PRIORITY_MS ? fresh : rest).push(pinned);
      }
      pinned = post;
    } else if (created > 0 && nowMs - created <= FRESH_POST_PRIORITY_MS) {
      fresh.push(post);
    } else {
      rest.push(post);
    }
  }

  fresh.sort((a, b) => postCreatedMs(b) - postCreatedMs(a) || b.id - a.id);
  rest.sort((a, b) => seededPostScore(a, seed) - seededPostScore(b, seed) || postCreatedMs(b) - postCreatedMs(a) || b.id - a.id);
  return [...(pinned ? [pinned] : []), ...fresh, ...rest];
}

/** Keep the current on-screen sequence; only append posts that are not already present. */
function feedEntryIdentity(post: HomePost): string {
  const key = String(post.feedEntryKey || "").trim();
  if (key) return key;
  return `post:${post.id}`;
}

function dedupeFeedEntries(list: HomePost[]): HomePost[] {
  const seen = new Set<string>();
  const out: HomePost[] = [];
  for (const post of list) {
    const key = feedEntryIdentity(post);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(post);
  }
  return out;
}

function stabilizeFeedOrder(previousOrdered: HomePost[], nextList: HomePost[]): HomePost[] {
  if (!previousOrdered.length) return dedupeFeedEntries(nextList);
  if (!nextList.length) return [];
  const nextByKey = new Map(nextList.map((p) => [feedEntryIdentity(p), p]));
  const seen = new Set<string>();
  const out: HomePost[] = [];
  for (const prev of previousOrdered) {
    const key = feedEntryIdentity(prev);
    const updated = nextByKey.get(key);
    if (!updated) continue;
    if (seen.has(key)) continue;
    out.push(updated);
    seen.add(key);
  }
  for (const post of nextList) {
    const key = feedEntryIdentity(post);
    if (seen.has(key)) continue;
    out.push(post);
    seen.add(key);
  }
  return out;
}

function dismissedPostsStorageKey(userId: string | number | undefined) {
  if (userId != null && String(userId) !== "" && Number(userId) > 0) {
    return `agrovibes.feed.dismissedPosts.v1.${userId}`;
  }
  return "agrovibes.feed.dismissedPosts.v1.anon";
}

function viewedStoriesStorageKey(userId: string | number | undefined) {
  if (userId != null && String(userId) !== "" && Number(userId) > 0) {
    return `agrovibes.stories.viewed.v1.${userId}`;
  }
  return "agrovibes.stories.viewed.v1.anon";
}

function storyIsUnviewed(story: HomeStory, viewedIds: Set<number>) {
  return !story.viewed && !viewedIds.has(story.id);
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

function normalizeIdentity(value: string) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function storyViewerOwns(
  story: HomeStory,
  viewerId: number,
  viewerNameKeys: Set<string>
): boolean {
  const sid = Number(story.userId);
  if (Number.isFinite(viewerId) && viewerId > 0 && Number.isFinite(sid) && sid > 0) {
    return sid === viewerId;
  }
  const storyName = normalizeIdentity(story.userName);
  if (!storyName || storyName === "you") return false;
  return viewerNameKeys.has(storyName);
}

/** Instagram-style: stories from people you follow (accepted), plus your own. */
function storyIsFromAcceptedFollow(
  story: HomeStory,
  followingUserIds: Set<number>,
  followingNameKeys: Set<string>
): boolean {
  const sid = Number(story.userId);
  if (Number.isFinite(sid) && sid > 0) {
    return followingUserIds.has(sid);
  }
  const storyName = normalizeIdentity(story.userName);
  if (!storyName) return false;
  return followingNameKeys.has(storyName);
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

function viewerOwnsStory(
  story: HomeStory,
  viewer: { id?: number; fullName?: string; username?: string } | null | undefined
) {
  if (!viewer) return false;
  const storyUserId = Number(story.userId);
  const viewerId = Number(viewer.id);
  if (Number.isFinite(storyUserId) && storyUserId > 0 && Number.isFinite(viewerId) && viewerId > 0) {
    return storyUserId === viewerId;
  }
  const storyName = normalizeIdentity(story.userName);
  if (!storyName || storyName === "you") return true;
  const viewerName = normalizeIdentity(viewer.fullName || "");
  const viewerUser = normalizeIdentity(String(viewer.username || "").replace(/^@+/, ""));
  return (viewerName.length > 0 && storyName === viewerName) || (viewerUser.length > 0 && storyName === viewerUser);
}

type AvatarLookup = { byId: Map<number, string>; byName: Map<string, string> };

function buildAvatarLookup(
  postsList: HomePost[],
  viewer: { id?: number; fullName?: string; username?: string; avatarUrl?: string } | null | undefined,
  socialByUserId: Map<number, string>
): AvatarLookup {
  const byId = new Map<number, string>(socialByUserId);
  const byName = new Map<string, string>();
  if (viewer) {
    const viewerId = Number(viewer.id);
    const viewerAvatar = typeof viewer.avatarUrl === "string" ? viewer.avatarUrl.trim() : "";
    if (Number.isFinite(viewerId) && viewerId > 0 && viewerAvatar) {
      byId.set(viewerId, viewerAvatar);
    }
    const viewerName = normalizeIdentity(viewer.fullName || "");
    if (viewerName && viewerAvatar) byName.set(viewerName, viewerAvatar);
    const viewerUser = normalizeIdentity(String(viewer.username || "").replace(/^@+/, ""));
    if (viewerUser && viewerAvatar) byName.set(viewerUser, viewerAvatar);
  }
  for (const post of postsList) {
    const avatar = post.authorAvatarUrl;
    if (typeof avatar !== "string" || !avatar.trim()) continue;
    const trimmed = avatar.trim();
    const postUserId = Number(post.userId);
    if (Number.isFinite(postUserId) && postUserId > 0) byId.set(postUserId, trimmed);
    const postName = normalizeIdentity(post.userName);
    if (postName) byName.set(postName, trimmed);
  }
  return { byId, byName };
}

function storyAuthorAvatarUri(
  story: HomeStory,
  viewer: { id?: number; fullName?: string; username?: string; avatarUrl?: string } | null | undefined,
  lookup: AvatarLookup,
  postsList: HomePost[]
): string | undefined {
  const fromStory = story.avatarUrl;
  if (typeof fromStory === "string" && fromStory.trim()) return fromStory.trim();
  const storyUserId = Number(story.userId);
  if (Number.isFinite(storyUserId) && storyUserId > 0) {
    const fromId = lookup.byId.get(storyUserId);
    if (fromId) return fromId;
  }
  const fromPosts = avatarFromHomePostsForStory(story, postsList);
  if (fromPosts) return fromPosts;
  const storyName = normalizeIdentity(story.userName);
  if (storyName) {
    const fromName = lookup.byName.get(storyName);
    if (fromName) return fromName;
  }
  if (viewerOwnsStory(story, viewer)) {
    const viewerAvatar = viewer?.avatarUrl;
    if (typeof viewerAvatar === "string" && viewerAvatar.trim()) return viewerAvatar.trim();
  }
  return undefined;
}

/** When story API omits avatarUrl, reuse a recent home post author's photo (same user id or display name). */
function avatarFromHomePostsForStory(head: HomeStory, postsList: HomePost[]): string | undefined {
  const uid = Number(head.userId);
  if (Number.isFinite(uid) && uid > 0) {
    for (const p of postsList) {
      if (Number(p.userId) === uid) {
        const a = p.authorAvatarUrl;
        if (typeof a === "string" && a.trim()) return a.trim();
      }
    }
  }
  const n = normalizeIdentity(head.userName);
  if (!n) return undefined;
  for (const p of postsList) {
    if (normalizeIdentity(p.userName) === n) {
      const a = p.authorAvatarUrl;
      if (typeof a === "string" && a.trim()) return a.trim();
    }
  }
  return undefined;
}

/** Stable key for grouping stories by author (prefer server user id). */
function storyAuthorKey(s: HomeStory): string {
  const sid = Number(s.userId);
  if (Number.isFinite(sid) && sid > 0) return `uid:${sid}`;
  const n = normalizeIdentity(s.userName);
  if (n && n !== "you") return `name:${n}`;
  return `row:${s.id}`;
}

function storyHasMedia(s: HomeStory) {
  return !!(s.videoUrl || s.imageUrl);
}

function storyTimeMs(s: HomeStory) {
  const t = Date.parse(String(s.createdAt || ""));
  return Number.isFinite(t) ? t : 0;
}

function formatStoryRelativeTime(createdAt: string | null | undefined) {
  const createdMs = Date.parse(String(createdAt || ""));
  if (!Number.isFinite(createdMs)) return "";
  const diffMs = Math.max(0, Date.now() - createdMs);
  const mins = Math.floor(diffMs / (60 * 1000));
  if (mins < 1) return "Just now";
  if (mins < 60) return mins === 1 ? "1min ago" : `${mins}mins ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? "1hr ago" : `${hours}hrs ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1day ago" : `${days}days ago`;
}

/** Oldest first (left-to-right segments like Instagram). */
function sortStoriesForPlayback(rows: HomeStory[]) {
  return [...rows].sort((a, b) => storyTimeMs(a) - storyTimeMs(b) || a.id - b.id);
}

function groupHasUnseenStories(group: { stories: HomeStory[] }, viewedIds: Set<number>) {
  return group.stories.some((s) => storyIsUnviewed(s, viewedIds));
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

/** Dot / pager index for horizontal image carousels (works with onScroll + paging; avoids relying on onMomentumScrollEnd only). */
function carouselIndexFromOffset(offsetX: number, pageWidth: number, maxIndex: number): number {
  if (pageWidth <= 0) return 0;
  const idx = Math.round(offsetX / pageWidth);
  return Math.min(maxIndex, Math.max(0, idx));
}

type HomeCommentRow = {
  id: string;
  user: string;
  text: string;
  likes: number;
  createdAt?: string;
  parentCommentId?: string;
  avatarUrl?: string;
  userId?: number;
};

type OtherStoryGroup = {
  key: string;
  userId: number | null;
  userName: string;
  avatarLabel: string;
  avatarUrl?: string | null;
  stories: HomeStory[];
};

const COMMENT_REPLY_INDENT = 14;
/** Direct replies stay collapsed until the user taps "View N more reply/replies" (even when N is 1). */
const REPLY_PREVIEW_VISIBLE = 0;
const STORY_TTL_MS = 24 * 60 * 60 * 1000;

function sortCommentsByTime(a: HomeCommentRow, b: HomeCommentRow) {
  const ta = Date.parse(a.createdAt || "") || 0;
  const tb = Date.parse(b.createdAt || "") || 0;
  if (ta !== tb) return tb - ta;
  return String(b.id).localeCompare(String(a.id));
}

/** Roots = top-level comments; children map = direct replies only (sorted). */
function buildCommentReplyTree(rows: HomeCommentRow[]) {
  const byId = new Map<string, HomeCommentRow>();
  for (const r of rows) byId.set(String(r.id), r);
  const children = new Map<string, HomeCommentRow[]>();
  const roots: HomeCommentRow[] = [];
  for (const r of rows) {
    const pid = r.parentCommentId ? String(r.parentCommentId) : "";
    if (pid && byId.has(pid)) {
      const list = children.get(pid) ?? [];
      list.push(r);
      children.set(pid, list);
    } else {
      roots.push(r);
    }
  }
  for (const [, list] of children) {
    list.sort(sortCommentsByTime);
  }
  roots.sort(sortCommentsByTime);
  return { children, roots };
}

function mergeRemoteAndLocalComments(remote: HomeCommentRow[], local: HomeCommentRow[]): HomeCommentRow[] {
  const remoteIds = new Set(remote.map((c) => String(c.id)));
  const merged = [...remote];
  for (const c of local) {
    if (!remoteIds.has(String(c.id))) merged.push(c);
  }
  return merged;
}

/** Handles alternate API/proxy keys and numeric ids so threading survives refetch. */
function normalizeCommentRow(c: Partial<HomeCommentRow> & Record<string, unknown>): HomeCommentRow {
  const pidRaw = c.parentCommentId ?? c["parent_comment_id"] ?? c["parentcommentid"];
  const parentCommentId =
    pidRaw != null && String(pidRaw).trim() !== "" && String(pidRaw) !== "null"
      ? String(pidRaw).trim()
      : undefined;
  const avRaw = c.avatarUrl ?? c["avatar_url"] ?? c["avatarUrl"];
  const avatarUrl = typeof avRaw === "string" && avRaw.trim() ? avRaw.trim() : undefined;
  const userIdRaw = c.userId ?? c["user_id"];
  const userIdNum = Number(userIdRaw);
  const userId = Number.isFinite(userIdNum) && userIdNum > 0 ? userIdNum : undefined;
  return {
    id: String(c.id ?? ""),
    user: String(c.user ?? ""),
    text: String(c.text ?? ""),
    likes: Number.isFinite(Number(c.likes)) ? Number(c.likes) : 0,
    createdAt: typeof c.createdAt === "string" ? c.createdAt : c.createdAt != null ? String(c.createdAt) : undefined,
    parentCommentId,
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(userId ? { userId } : {})
  };
}

/**
 * When the server omits parent_comment_id (legacy rows / older deploy), infer a parent from a leading @mention
 * so replies stay nested after closing and reopening the sheet.
 */
function inferParentFromMention(rows: HomeCommentRow[]): HomeCommentRow[] {
  if (!rows.length) return rows;
  const byId = new Map<string, HomeCommentRow>();
  for (const r of rows) {
    byId.set(String(r.id), { ...r });
  }
  const chronological = [...rows].sort((a, b) => {
    const ta = Date.parse(a.createdAt || "") || 0;
    const tb = Date.parse(b.createdAt || "") || 0;
    if (ta !== tb) return ta - tb;
    return String(a.id).localeCompare(String(b.id));
  });
  const seenChrono: HomeCommentRow[] = [];
  for (const r of chronological) {
    const cur = byId.get(String(r.id))!;
    if (!cur.parentCommentId) {
      const match = String(cur.text || "").trim().match(/^@([^\s@]+)/u);
      if (match) {
        const mentionNorm = normalizeIdentity(match[1]);
        if (mentionNorm) {
          for (let i = seenChrono.length - 1; i >= 0; i--) {
            if (normalizeIdentity(seenChrono[i].user) === mentionNorm) {
              cur.parentCommentId = String(seenChrono[i].id);
              break;
            }
          }
        }
      }
    }
    seenChrono.push(cur);
  }
  return rows.map((r) => byId.get(String(r.id))!);
}

function normalizeStoryRow(raw: Partial<HomeStory> & Record<string, unknown>): HomeStory {
  const userName = String(raw.userName ?? raw["user_name"] ?? "You").trim();
  const avatarLabelRaw = String(raw.avatarLabel ?? raw["avatar_label"] ?? userName.charAt(0) ?? "U").trim();
  const video = (raw.videoUrl as string | null | undefined) ?? (raw["video_url"] as string | null | undefined) ?? null;
  const image = (raw.imageUrl as string | null | undefined) ?? (raw["image_url"] as string | null | undefined) ?? null;
  const avRaw = raw.avatarUrl ?? raw["avatar_url"];
  const avatarUrl = typeof avRaw === "string" && avRaw.trim() ? avRaw.trim() : undefined;
  return {
    id: Number(raw.id ?? Date.now()),
    userId: raw.userId != null ? Number(raw.userId) : raw["user_id"] != null ? Number(raw["user_id"]) : undefined,
    userName,
    district: String(raw.district ?? "My Farm"),
    avatarLabel: (avatarLabelRaw || "U").charAt(0).toUpperCase(),
    ...(avatarUrl ? { avatarUrl } : {}),
    hasNew: raw.hasNew != null ? !!raw.hasNew : raw["has_new"] != null ? !!raw["has_new"] : true,
    viewed: !!raw.viewed,
    videoUrl: video || undefined,
    imageUrl: image || undefined,
    creativeMeta:
      raw.creativeMeta && typeof raw.creativeMeta === "object"
        ? (raw.creativeMeta as HomeStory["creativeMeta"])
        : raw["creative_meta"] && typeof raw["creative_meta"] === "object"
          ? (raw["creative_meta"] as HomeStory["creativeMeta"])
          : null,
    viewerHasLiked: !!raw.viewerHasLiked,
    createdAt:
      typeof raw.createdAt === "string"
        ? raw.createdAt
        : typeof raw["created_at"] === "string"
          ? String(raw["created_at"])
          : undefined
  };
}

function mergeStories(remote: HomeStory[], optimistic: HomeStory[]): HomeStory[] {
  const byKey = new Map<string, HomeStory>();
  const put = (s: HomeStory) => {
    if (!isStoryFresh(s)) return;
    const key = `${normalizeIdentity(s.userName)}:${s.videoUrl || ""}:${s.imageUrl || ""}`;
    byKey.set(key, s);
  };
  for (const s of remote) put(s);
  for (const s of optimistic) {
    if (!s.videoUrl && !s.imageUrl) continue;
    if (isStoryFresh(s)) put(s);
  }
  return [...byKey.values()].sort((a, b) => {
    const ta = Date.parse(String(a.createdAt || "")) || 0;
    const tb = Date.parse(String(b.createdAt || "")) || 0;
    return tb - ta;
  });
}

function isStoryFresh(story: Pick<HomeStory, "createdAt">) {
  if (!story.createdAt) return false;
  const created = Date.parse(String(story.createdAt));
  return Number.isFinite(created) && Date.now() - created <= STORY_TTL_MS;
}

function dedupeHomePosts(rows: HomePost[]): HomePost[] {
  const seen = new Set<string>();
  const out: HomePost[] = [];
  for (const post of rows) {
    const mediaKey = post.videoUrl ? `video:${post.videoUrl}` : post.imageUrl ? `image:${post.imageUrl}` : `id:${post.id}`;
    const key = post.videoUrl ? `${mediaKey}:${normalizeIdentity(post.userName)}:${post.caption}` : `id:${post.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(post);
  }
  return out;
}

function applyPendingHomePost(rows: HomePost[], pending?: HomePost): HomePost[] {
  if (!pending) return dedupeHomePosts(rows);
  const deduped = dedupeHomePosts(rows);
  const idx = deduped.findIndex((p) => p.id === pending.id);
  if (idx >= 0) {
    const next = [...deduped];
    const [existing] = next.splice(idx, 1);
    return [{ ...existing, ...pending }, ...next];
  }
  return dedupeHomePosts([pending, ...rows]);
}

function formatCommentRelativeTime(iso?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const diff = Math.max(0, Date.now() - t);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w`;
  const months = Math.floor(days / 30);
  return `${Math.max(1, months)}mo`;
}

function commentInteractionKey(postId: number, commentId: string) {
  return `${postId}:${commentId}`;
}

/** Cached feed stills — prefers disk cache over RN Image for scroll performance. */
const FeedMediaImage = React.memo(function FeedMediaImage({
  uri,
  style,
  contentFit = "cover"
}: {
  uri: string;
  style: ImageStyle | ImageStyle[];
  contentFit?: "cover" | "contain";
}) {
  const clean = String(uri || "").trim();
  if (!clean) {
    return <View style={[{ backgroundColor: "#1a1a1a" }, style as ViewStyle]} />;
  }
  return (
    <FeedImage
      source={{ uri: clean }}
      style={style}
      contentFit={contentFit}
      cachePolicy="memory-disk"
      recyclingKey={clean}
      transition={0}
    />
  );
});

function FeedPostVideo({
  uri,
  hlsUrl,
  playbackUrl,
  style,
  posterUri
}: {
  uri: string;
  hlsUrl?: string | null;
  playbackUrl?: string | null;
  style: ViewStyle;
  posterUri?: string;
}) {
  const sources = useMemo(() => videoPlaybackSources(uri, hlsUrl, playbackUrl), [uri, hlsUrl, playbackUrl]);
  const [sourceIndex, setSourceIndex] = useState(0);
  const sourceIndexRef = useRef(0);
  sourceIndexRef.current = sourceIndex;
  const activeUri = normalizeVideoPlaybackUri(sources[sourceIndex] ?? uri);
  const videoRef = useRef<AppVideoHandle | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [showPoster, setShowPoster] = useState(Boolean(posterUri));

  useEffect(() => {
    setBlocked(false);
    setSourceIndex(0);
    sourceIndexRef.current = 0;
    setShowPoster(Boolean(posterUri));
  }, [uri, hlsUrl, playbackUrl, posterUri]);

  const onStatus = useCallback((status: AppPlaybackStatus) => {
    if (status.isLoaded) {
      const { width: w, height: h } = readVideoSizeFromPlaybackStatus(status);
      if (isOversizedFeedVideo(w, h)) {
        setBlocked(true);
        void videoRef.current?.pauseAsync().catch(() => {});
        void videoRef.current?.unloadAsync().catch(() => {});
      } else {
        setShowPoster(false);
      }
      return;
    }
    if (status.error) {
      const idx = sourceIndexRef.current;
      console.warn("[Cropvibe Video]", activeUri.slice(0, 160), status.error);
      const action = nextVideoErrorAction(status.error, idx, sources.length);
      if (action === "next-source") {
        const next = idx + 1;
        if (next < sources.length) {
          sourceIndexRef.current = next;
          setSourceIndex(next);
        } else {
          setBlocked(true);
        }
      } else if (idx >= sources.length - 1) {
        setBlocked(true);
      }
    }
  }, [activeUri, sources.length]);

  if (blocked) {
    return posterUri ? (
      <FeedImage source={{ uri: posterUri }} style={style as ImageStyle} contentFit="cover" recyclingKey={posterUri} />
    ) : (
      <View style={[style, { backgroundColor: "#111" }]} />
    );
  }

  return (
    <View style={style}>
      <AppVideo
        key={`${uri}-${sourceIndex}`}
        ref={(r) => {
          videoRef.current = r;
        }}
        style={StyleSheet.absoluteFillObject}
        source={activeUri}
        contentFit="cover"
        shouldPlay
        isLooping
        isMuted
        nativeControls={false}
        onPlaybackStatusUpdate={onStatus}
        onFirstFrameRender={() => setShowPoster(false)}
      />
      {showPoster && posterUri ? (
        <FeedImage
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFillObject as ImageStyle}
          contentFit="cover"
          recyclingKey={posterUri}
        />
      ) : null}
    </View>
  );
}

type ReelLikeBurstProps = {
  postId: number;
  trigger: number;
  /** Persists across list item remounts so returning to a liked reel does not replay the burst. */
  seenRef: React.MutableRefObject<Record<number, number>>;
};

function ReelLikeBurst({ postId, trigger, seenRef }: ReelLikeBurstProps) {
  const [hearts, setHearts] = useState<
    Array<{
      id: string;
      progress: Animated.Value;
      leftPct: number;
      topPct: number;
      xFrom: number;
      xTo: number;
      yLift: number;
      size: number;
      delay: number;
    }>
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
        Animated.timing(h.progress, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true
        })
      ]).start();
    });
    const clearT = setTimeout(() => setHearts([]), 1050);
    return () => clearTimeout(clearT);
  }, [trigger, postId, seenRef]);

  if (!hearts.length) return null;
  return (
    <View style={styles.reelLikeBurstLayer} pointerEvents="none">
      {hearts.map((h) => {
        const translateY = h.progress.interpolate({
          inputRange: [0, 1],
          outputRange: [14, -h.yLift]
        });
        const translateX = h.progress.interpolate({
          inputRange: [0, 1],
          outputRange: [h.xFrom, h.xTo]
        });
        const scale = h.progress.interpolate({
          inputRange: [0, 0.22, 1],
          outputRange: [0.55, 1.2, 0.9]
        });
        const opacity = h.progress.interpolate({
          inputRange: [0, 0.2, 0.75, 1],
          outputRange: [0, 1, 0.95, 0]
        });
        return (
          <Animated.View
            key={h.id}
            style={{
              position: "absolute",
              left: `${h.leftPct}%`,
              top: `${h.topPct}%`,
              transform: [{ translateX }, { translateY }, { scale }],
              opacity
            }}
          >
            <Ionicons name="heart" size={h.size} color="#C9FF35" />
          </Animated.View>
        );
      })}
    </View>
  );
}

export function HomeScreen({ refreshToken = 0, onOpenCreate, takePendingFeedPost }: HomeScreenProps) {
  const { t, language } = useLanguage();

  const displayPersonName = React.useCallback(
    (name: string) => formatDisplayName(name, language, t),
    [language, t]
  );

  const displayFeedCopy = React.useCallback(
    (text: string) => formatFeedText(text, language, t),
    [language, t]
  );

  const displayPostCaption = React.useCallback(
    (caption: string | null | undefined) => formatReelCaption(caption, language, t),
    [language, t]
  );
  const { token, user, refreshUser } = useAuth();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isCompactHomeChrome = windowHeight > 0 && windowHeight < 700;
  const isFocused = useIsFocused();
  const appIsActive = useAppIsActive();
  const [feedPlaybackSuspended, setFeedPlaybackSuspendedLocal] = useState(false);
  const canPlayMedia = isFocused && !feedPlaybackSuspended;
  const canPlayReelFeed = canPlayMedia;

  const modalTopInset = useModalTopChromeInset();

  /** Keep reel actions above Android gesture / 3-button navigation bar. */
  const modalBottomInset = useMemo(() => {
    if (Platform.OS === "android") return Math.max(insets.bottom, 24);
    return Math.max(insets.bottom, 16);
  }, [insets.bottom]);

  const homeTabLabel = React.useCallback(
    (tab: HomeTopTab) => {
      if (tab === "live") return t("tabLive");
      if (tab === "schemes") return t("tabSchemes");
      if (tab === "Feed") return t("tabFeed");
      if (tab === "Friends") return t("tabFriends");
      return tab;
    },
    [t]
  );

  const labelForFollowStatus = React.useCallback(
    (
      viewerStatus: string | undefined,
      localViewerStatus: string | undefined,
      legacyStatus: "none" | "pending" | "accepted",
      busy: boolean
    ) => {
      // Prefer server relationship when present — stale local "accepted" must not hide pending requests.
      if (viewerStatus === "accepted") return t("following");
      if (viewerStatus === "pending") return t("requested");
      if (viewerStatus === "none") {
        if (busy) return t("followBusy");
        return t("follow");
      }
      if (localViewerStatus === "accepted" || legacyStatus === "accepted") return t("following");
      if (localViewerStatus === "pending" || legacyStatus === "pending") return t("requested");
      if (busy) return t("followBusy");
      return t("follow");
    },
    [t]
  );

  const resolveFollowStatus = React.useCallback(
    (
      viewerStatus: string | undefined,
      localViewerStatus: string | undefined,
      legacyStatus: "none" | "pending" | "accepted"
    ): "none" | "pending" | "accepted" => {
      if (viewerStatus === "accepted") return "accepted";
      if (viewerStatus === "pending") return "pending";
      if (viewerStatus === "none") return "none";
      if (localViewerStatus === "accepted" || legacyStatus === "accepted") return "accepted";
      if (localViewerStatus === "pending" || legacyStatus === "pending") return "pending";
      return "none";
    },
    []
  );

  const feedMediaWidth = windowWidth - 20;
  const [stories, setStories] = useState<HomeStory[]>([]);
  const [posts, setPosts] = useState<HomePost[]>([]);
  const [feedHasMore, setFeedHasMore] = useState(true);
  const [feedLoadingMore, setFeedLoadingMore] = useState(false);
  const feedNextCursorRef = useRef<number | null>(null);
  const feedLoadMoreInFlightRef = useRef(false);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const [manualRefreshToken, setManualRefreshToken] = useState(0);
  const refreshPendingRef = useRef(0);
  const onPullRefresh = useCallback(() => {
    refreshPendingRef.current = 1;
    setIsPullRefreshing(true);
    setFeedShuffleSeed(Date.now());
    setManualRefreshToken((v) => v + 1);
  }, []);

  const [feedShuffleSeed, setFeedShuffleSeed] = useState(() => Date.now());
  /** Avoid preserving cache order on the first network paint after app open. */
  const hasLoadedFeedFromNetworkRef = useRef(false);
  const [dismissedPostIds, setDismissedPostIds] = useState<number[]>([]);
  const [dismissedHydrated, setDismissedHydrated] = useState(false);
  const [reportTargetPost, setReportTargetPost] = useState<HomePost | null>(null);
  const postsRef = useRef<HomePost[]>([]);
  postsRef.current = posts;
  const [viewedStoryIds, setViewedStoryIds] = useState<Set<number>>(new Set());
  const [viewedStoriesHydrated, setViewedStoriesHydrated] = useState(false);
  const [playingPostId, setPlayingPostId] = useState<number | null>(null);
  const playingPostIdRef = useRef<number | null>(null);
  playingPostIdRef.current = playingPostId;
  /** Pin the reel across immersive enter/exit so layout thrash cannot jump the feed. */
  const restoreFeedPostIdRef = useRef<number | null>(null);
  const [activePost, setActivePost] = useState<HomePost | null>(null);
  /** Immersive reel mode — expands the feed list in-place (no Modal / second video player). */
  const [reelImmersiveMode, setReelImmersiveMode] = useState(false);
  /** Fallback modal only when a post is not in the home feed (notifications, deep links). */
  const [reelModalViewer, setReelModalViewer] = useState<{ posts: HomePost[]; initialIndex: number } | null>(null);
  const feedIgnoreViewabilityUntilRef = useRef(0);

  const openPostAuthorProfile = React.useCallback(
    (post: HomePost) => {
      const postUserId = Number(post.userId);
      const normalizedPostName = normalizeIdentity(post.userName);
      const normalizedCurrentUserName = normalizeIdentity(user?.fullName || "");
      const isOwn =
        (postUserId > 0 && postUserId === Number(user?.id)) ||
        (!postUserId && normalizedPostName.length > 0 && normalizedPostName === normalizedCurrentUserName);
      setReelModalViewer(null);
      clearReturnToNotifications();
      requestCloseNotificationSheet();
      if (isOwn) {
        setReelImmersiveMode(false);
        navigateToMyProfile();
        return;
      }
      navigateToPublicProfile({
        userId: postUserId > 0 ? postUserId : undefined,
        userName: resolvePersonDisplayName({ fullName: post.userName, fallback: post.userName }),
        avatarUrl: post.authorAvatarUrl ?? null
      });
    },
    [user?.fullName, user?.id]
  );

  const openReposterProfile = React.useCallback(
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
      setReelImmersiveMode(false);
      setReelModalViewer(null);
      clearReturnToNotifications();
      requestCloseNotificationSheet();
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
    [user?.id]
  );

  const reelFeedListRef = useRef<FlatList<HomePost> | null>(null);
  const reelBackgroundMusicRef = useRef<{ postId: number; sound: Audio.Sound } | null>(null);
  const [sharePost, setSharePost] = useState<HomePost | null>(null);
  const [repostPost, setRepostPost] = useState<HomePost | null>(null);
  const [repostFeedItems, setRepostFeedItems] = useState<HomePost[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUser[]>([]);
  const [activeReelOptionsPost, setActiveReelOptionsPost] = useState<HomePost | null>(null);
  const [optimisticStories, setOptimisticStories] = useState<HomeStory[]>([]);
  const optimisticStoriesRef = useRef(optimisticStories);
  optimisticStoriesRef.current = optimisticStories;
  const suggestionsLoadStartedRef = useRef(false);
  const [activeCommentsPost, setActiveCommentsPost] = useState<HomePost | null>(null);
  const [likesSheetPost, setLikesSheetPost] = useState<HomePost | null>(null);
  const [likesSheetUsers, setLikesSheetUsers] = useState<PostLiker[]>([]);
  const [likesSheetLoading, setLikesSheetLoading] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const commentSubmittingRef = useRef(false);
  const [replyingTo, setReplyingTo] = useState<{ id: string; user: string } | null>(null);
  const [commentsByPost, setCommentsByPost] = useState<Record<number, HomeCommentRow[]>>({});
  /** Parent comment ids whose direct replies are fully expanded (only used when direct reply count > REPLY_PREVIEW_VISIBLE). */
  const [expandedReplyThreads, setExpandedReplyThreads] = useState<Record<string, boolean>>({});
  const [commentInteractions, setCommentInteractions] = useState<Record<string, { liked: boolean; disliked: boolean }>>({});
  const [isStoryOpen, setStoryOpen] = useState(false);
  const [activeStoryIndex, setActiveStoryIndex] = useState(0);
  /** Only this user's stories are shown in the viewer (Instagram-style, not a global merged list). */
  const [storyPlaybackQueue, setStoryPlaybackQueue] = useState<HomeStory[]>([]);
  const [storyReplyDraft, setStoryReplyDraft] = useState("");
  const [storyReplyBusy, setStoryReplyBusy] = useState(false);
  const [storyViewersOpen, setStoryViewersOpen] = useState(false);
  const [storyViewers, setStoryViewers] = useState<StoryViewer[]>([]);
  const [storyViewersCount, setStoryViewersCount] = useState(0);
  const [storyViewersLikesCount, setStoryViewersLikesCount] = useState(0);
  const [storyForwardBody, setStoryForwardBody] = useState<string | null>(null);
  const [reelStoryComposerPost, setReelStoryComposerPost] = useState<HomePost | null>(null);
  const [storyViewersLoading, setStoryViewersLoading] = useState(false);
  const [storyDeleteBusy, setStoryDeleteBusy] = useState(false);
  const [storyLikedIds, setStoryLikedIds] = useState<Set<number>>(() => new Set());
  const [storyLikeBusy, setStoryLikeBusy] = useState(false);
  const [activeHomeTab, setActiveHomeTabRaw] = useState<HomeTopTab>("Feed");
  const tabFadeAnim = useRef(new Animated.Value(1)).current;
  const tabSlideAnim = useRef(new Animated.Value(0)).current;
  const tabScaleAnim = useRef(new Animated.Value(1)).current;
  const setActiveHomeTab = useCallback((tab: HomeTopTab) => {
    Animated.parallel([
      Animated.timing(tabFadeAnim, { toValue: 0, duration: 100, useNativeDriver: true }),
      Animated.timing(tabSlideAnim, { toValue: 12, duration: 100, useNativeDriver: true }),
      Animated.timing(tabScaleAnim, { toValue: 0.97, duration: 100, useNativeDriver: true }),
    ]).start(() => {
      setActiveHomeTabRaw(tab);
      tabSlideAnim.setValue(-12);
      Animated.parallel([
        Animated.timing(tabFadeAnim, { toValue: 1, duration: 220, useNativeDriver: true }),
        Animated.spring(tabSlideAnim, { toValue: 0, useNativeDriver: true, tension: 80, friction: 10 }),
        Animated.spring(tabScaleAnim, { toValue: 1, useNativeDriver: true, tension: 65, friction: 8 }),
      ]).start();
    });
  }, [tabFadeAnim, tabSlideAnim, tabScaleAnim]);
  const [liveJoinPostId, setLiveJoinPostId] = useState<number | null>(null);
  const [watchingLivePost, setWatchingLivePost] = useState<HomePost | null>(null);
  const [followingUserIds, setFollowingUserIds] = useState<Set<number>>(new Set());
  const [socialAvatarsByUserId, setSocialAvatarsByUserId] = useState<Map<number, string>>(() => new Map());
  const [followerUserIds, setFollowerUserIds] = useState<Set<number>>(new Set());
  const [socialNetworkHydrated, setSocialNetworkHydrated] = useState(false);
  /** Accepted following (name + id) for share sheet — not only users who appear as post authors. */
  const [followingSharePeers, setFollowingSharePeers] = useState<
    Array<{ id: number; name: string; avatarUrl?: string | null }>
  >([]);
  const [relationships, setRelationships] = useState<Record<number, { viewerStatus: string; reverseStatus: string; canFollowBack: boolean }>>({});
  const [followBusyByUserId, setFollowBusyByUserId] = useState<Record<number, boolean>>({});
  const [legacyFollowStateByName, setLegacyFollowStateByName] = useState<Record<string, "none" | "pending" | "accepted">>({});
  const [legacyRelationshipByName, setLegacyRelationshipByName] = useState<Record<string, { viewerStatus: "none" | "pending" | "accepted"; canFollowBack: boolean }>>({});
  const [suggestedUsers, setSuggestedUsers] = useState<UserSearchRecord[]>([]);
  const [suggestedMutualByUserId, setSuggestedMutualByUserId] = useState<Record<number, MutualConnectionInfo>>({});
  const [suggestedFollowBusy, setSuggestedFollowBusy] = useState<Record<number, boolean>>({});
  const [suggestedFollowDone, setSuggestedFollowDone] = useState<Set<number>>(new Set());
  const [suggestedDismissed, setSuggestedDismissed] = useState<Set<number>>(new Set());
  const [likeBusyByPostId, setLikeBusyByPostId] = useState<Record<number, boolean>>({});
  const likeToggleInFlightRef = useRef<Record<number, boolean>>({});
  const postLikedByIdRef = useRef<Record<number, boolean>>({});
  const [reelLikeBurstByPostId, setReelLikeBurstByPostId] = useState<Record<number, number>>({});
  const [carouselPageByPostId, setCarouselPageByPostId] = useState<Record<number, number>>({});
  const reelLikeBurstSeenRef = useRef<Record<number, number>>({});
  const [activeReelMusicPostId, setActiveReelMusicPostId] = useState<number | null>(null);
  /** Web: start muted (browser autoplay). Native: start with sound so reel / track audio is audible. */
  const [isReelMuted, setIsReelMuted] = useState(Platform.OS === "web");
  const [reelUserPaused, setReelUserPaused] = useState(false);
  /** Ephemeral center icon in full-screen reel viewer after tap mute/unmute (Instagram-style). */
  const [reelMuteFeedback, setReelMuteFeedback] = useState<"muted" | "unmuted" | null>(null);
  const [saveBusyByPostId, setSaveBusyByPostId] = useState<Record<number, boolean>>({});
  const [reelSlotHeight, setReelSlotHeight] = useState(0);
  const [reelFrameWidth, setReelFrameWidth] = useState(0);
  const [storyViewport, setStoryViewport] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [storyHoldPaused, setStoryHoldPaused] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  const storyAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const storyPausedRef = useRef(false);
  const storyProgressAtPauseRef = useRef(0);
  const nextStoryRef = useRef<() => void>(() => {});
  const commentsFetchSeqRef = useRef(0);
  const [feedResumeToken, setFeedResumeToken] = useState(0);
  const reelVideoHandlesRef = useRef<Record<number, ContainedAppVideoHandle | null>>({});
  const reelTapTsRef = useRef<Record<number, number>>({});
  const reelTapTimeoutRef = useRef<Record<number, ReturnType<typeof setTimeout> | null>>({});

  const reelSlotHeightForPaging = useCallback(() => {
    return reelSlotHeight > 0 ? reelSlotHeight : Math.max(420, Math.round(windowHeight * 0.62));
  }, [reelSlotHeight, windowHeight]);

  /** Feed uses measured frame height. Immersive fills the screen immediately (stale short height = black gap + next reel peek). */
  const effectiveReelSlotHeight = useMemo(() => {
    const feedFallback = Math.max(420, Math.round(windowHeight * 0.62));
    if (reelImmersiveMode) {
      if (reelSlotHeight >= Math.round(windowHeight * 0.88)) return reelSlotHeight;
      return Math.max(windowHeight, reelSlotHeight || 0, 1);
    }
    return reelSlotHeight > 0 ? reelSlotHeight : feedFallback;
  }, [reelImmersiveMode, reelSlotHeight, windowHeight]);

  const clearReelTapTimeouts = useCallback(() => {
    for (const key of Object.keys(reelTapTimeoutRef.current)) {
      const id = Number(key);
      const timer = reelTapTimeoutRef.current[id];
      if (timer) clearTimeout(timer);
      reelTapTimeoutRef.current[id] = null;
    }
  }, []);

  const lastActiveReelIdRef = useRef<number | null>(null);
  const reelMuteFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    for (const p of posts) {
      if (postLikedByIdRef.current[p.id] === undefined) {
        postLikedByIdRef.current[p.id] = !!p.viewerHasLiked;
      }
    }
  }, [posts]);

  useEffect(() => {
    if (!reelModalViewer?.posts.length) return;
    for (const p of reelModalViewer.posts) {
      postLikedByIdRef.current[p.id] = !!p.viewerHasLiked;
    }
    const start = Math.max(0, reelModalViewer.initialIndex);
    for (const p of reelModalViewer.posts.slice(start, start + 2)) {
      prefetchPostMedia(p, { warmVideo: true });
    }
  }, [reelModalViewer?.posts, reelModalViewer?.initialIndex]);

  useEffect(() => {
    return subscribeFeedPlaybackSuspended((suspended) => {
      setFeedPlaybackSuspendedLocal(suspended);
      if (!suspended && Platform.OS !== "web") {
        void Audio.setAudioModeAsync({
          allowsRecordingIOS: false,
          playsInSilentModeIOS: true,
          // Android Modal/Dialog pauses the Activity; without this, expo-av throws
          // AudioFocusNotAcquiredException ("experience is currently in the background").
          staysActiveInBackground: true,
          interruptionModeIOS: InterruptionModeIOS.MixWithOthers,
          shouldDuckAndroid: true,
          interruptionModeAndroid: InterruptionModeAndroid.DuckOthers,
          playThroughEarpieceAndroid: false
        });
      }
    });
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const task = InteractionManager.runAfterInteractions(() => {
      void Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
        // Required for fullscreen Modal reels on Android (Activity onPause while still visible).
        staysActiveInBackground: true,
        interruptionModeIOS: InterruptionModeIOS.MixWithOthers,
        shouldDuckAndroid: true,
        interruptionModeAndroid: InterruptionModeAndroid.DuckOthers,
        playThroughEarpieceAndroid: false
      });
    });
    return () => task.cancel?.();
  }, []);

  const viewabilityConfig = useMemo(
    () => ({ itemVisiblePercentThreshold: 35, minimumViewTime: 0 }),
    []
  );
  const reelViewabilityConfig = useMemo(
    () => ({ itemVisiblePercentThreshold: 40, minimumViewTime: 0 }),
    []
  );

  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      if (Date.now() < feedIgnoreViewabilityUntilRef.current) return;
      const ordered = viewableItems
        .filter((v) => v.isViewable && v.item != null)
        .map((v) => ({ post: v.item as HomePost, index: v.index ?? 0 }))
        .sort((a, b) => a.index - b.index);
      // Keep last active id if nothing is reported yet (common on first layout).
      if (ordered.length === 0) return;
      const primary = ordered[ordered.length - 1];
      lastPlayingIndexRef.current = primary.index;
      setPlayingPostId((cur) => (cur === primary.post.id ? cur : primary.post.id));
      prefetchPostMedia(primary.post);
      prefetchUpcomingPosts(tabPostsRef.current, primary.index, 1);
    },
    []
  );

  const tabPostsRef = useRef<HomePost[]>([]);
  const lastPlayingIndexRef = useRef(0);

  const viewabilityCallbackRef = useRef(onViewableItemsChanged);
  viewabilityCallbackRef.current = onViewableItemsChanged;

  const onViewableItemsChangedRef = useRef(
    (info: { viewableItems: ViewToken[]; changed: ViewToken[] }) => {
      viewabilityCallbackRef.current(info);
    }
  );

  const viewerUserId = Number(user?.id) || undefined;

  const reloadBlockedUsers = useCallback(async () => {
    if (!token) {
      setBlockedUsers([]);
      return;
    }
    const users = await loadBlockedUsers(token, user?.id);
    setBlockedUsers(users);
    if (users.length) {
      setPosts((prev) => filterPostsByBlockedUsers(prev, users));
      setRepostFeedItems((prev) => filterPostsByBlockedUsers(prev, users));
    }
  }, [token, user?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setBlockedUsers([]);
      return;
    }
    void peekCachedBlockedUsers(user?.id).then((cached) => {
      if (!cancelled && cached.length) setBlockedUsers(cached);
    });
    const task = InteractionManager.runAfterInteractions(() => {
      void reloadBlockedUsers();
    });
    return () => {
      cancelled = true;
      task.cancel?.();
    };
  }, [reloadBlockedUsers, token, user?.id]);

  useEffect(() => {
    const unsubscribe = subscribeBlockedUsersChanged(() => {
      void reloadBlockedUsers();
    });
    return unsubscribe;
  }, [reloadBlockedUsers]);

  useEffect(() => {
    return subscribePostDeleted((postId) => {
      const id = Number(postId);
      if (!Number.isFinite(id) || id <= 0) return;
      setPosts((prev) => prev.filter((p) => Number(p.id) !== id));
      setRepostFeedItems((prev) => prev.filter((p) => Number(p.id) !== id));
      setPlayingPostId((cur) => (cur === id ? null : cur));
      setActiveReelOptionsPost((cur) => (cur?.id === id ? null : cur));
      setReelModalViewer((v) => {
        if (!v) return null;
        const nextPosts = v.posts.filter((p) => Number(p.id) !== id);
        if (!nextPosts.length) return null;
        return {
          posts: nextPosts,
          initialIndex: Math.min(v.initialIndex, nextPosts.length - 1)
        };
      });
      void removePostFromHomeFeedCache(id, user?.id);
    });
  }, [user?.id]);

  const visiblePosts = useMemo(() => {
    const blockedFiltered = filterPostsByBlockedUsers(posts, blockedUsers);
    const me = Number(viewerUserId);
    return blockedFiltered.filter((p) => {
      if (!p.authorIsPrivate) return true;
      const uid = Number(p.userId);
      if (Number.isFinite(me) && me > 0 && uid === me) return true;
      if (Number.isFinite(uid) && uid > 0 && followingUserIds.has(uid)) return true;
      const rel = Number.isFinite(uid) && uid > 0 ? relationships[uid] : null;
      if (rel?.viewerStatus === "accepted") return true;
      return false;
    });
  }, [posts, blockedUsers, followingUserIds, relationships, viewerUserId]);
  const visibleRepostFeedItems = useMemo(() => {
    const blockedFiltered = filterPostsByBlockedUsers(repostFeedItems, blockedUsers);
    const me = Number(viewerUserId);
    return blockedFiltered.filter((p) => {
      if (!p.authorIsPrivate) return true;
      const uid = Number(p.userId);
      if (Number.isFinite(me) && me > 0 && uid === me) return true;
      if (Number.isFinite(uid) && uid > 0 && followingUserIds.has(uid)) return true;
      const rel = Number.isFinite(uid) && uid > 0 ? relationships[uid] : null;
      if (rel?.viewerStatus === "accepted") return true;
      return false;
    });
  }, [repostFeedItems, blockedUsers, followingUserIds, relationships, viewerUserId]);

  const rawTabPosts = useMemo(() => {
    const nowMs = Date.now();
    const dismissed = new Set(dismissedPostIds);
    const strip = (list: HomePost[]) => list.filter((p) => !dismissed.has(p.id));
    if (activeHomeTab === "Feed") {
      return orderPostsForFeed(
        mergeRepostFeedItems(
          strip(visiblePosts).filter((p) => !isLivePost(p)),
          visibleRepostFeedItems
        ),
        feedShuffleSeed,
        nowMs
      );
    }
    if (activeHomeTab === "Friends") {
      return orderPostsForFeed(
        strip(
          visiblePosts.filter((p) => {
            if (!p.videoUrl) return false;
            if (isLivePost(p)) return false;
            const uid = Number(p.userId);
            return Number.isFinite(uid) && uid > 0 && followingUserIds.has(uid);
          })
        ),
        feedShuffleSeed,
        nowMs,
        viewerUserId
      );
    }
    if (activeHomeTab === "live") {
      return orderPostsForFeed(strip(visiblePosts.filter((p) => !!p.videoUrl)), feedShuffleSeed, nowMs, viewerUserId);
    }
    return orderPostsForFeed(strip(visiblePosts), feedShuffleSeed, nowMs, viewerUserId);
  }, [activeHomeTab, visiblePosts, visibleRepostFeedItems, followingUserIds, dismissedPostIds, feedShuffleSeed, viewerUserId]);

  const stableTabPostsRef = useRef<HomePost[]>([]);
  const lastFeedShuffleSeedRef = useRef(feedShuffleSeed);
  const lastHomeTabRef = useRef(activeHomeTab);
  const tabPosts = useMemo(() => {
    const tabChanged = lastHomeTabRef.current !== activeHomeTab;
    const reshuffled = lastFeedShuffleSeedRef.current !== feedShuffleSeed;
    lastHomeTabRef.current = activeHomeTab;
    lastFeedShuffleSeedRef.current = feedShuffleSeed;
    if (tabChanged || reshuffled || !stableTabPostsRef.current.length) {
      const fresh = dedupeFeedEntries(rawTabPosts);
      stableTabPostsRef.current = fresh;
      return fresh;
    }
    const stabilized = stabilizeFeedOrder(stableTabPostsRef.current, rawTabPosts);
    stableTabPostsRef.current = stabilized;
    return stabilized;
  }, [rawTabPosts, feedShuffleSeed, activeHomeTab]);

  tabPostsRef.current = tabPosts;

  const scrollReelFeedToIndex = useCallback((index: number, animated = false) => {
    if (index < 0) return;
    lastPlayingIndexRef.current = index;
    const post = tabPostsRef.current[index];
    if (post) setPlayingPostId(post.id);
    const slotH = effectiveReelSlotHeight;
    requestAnimationFrame(() => {
      try {
        reelFeedListRef.current?.scrollToOffset({
          offset: index * slotH,
          animated
        });
      } catch {
        try {
          reelFeedListRef.current?.scrollToIndex({ index, animated, viewPosition: 0 });
        } catch {
          // ignore — layout may not be ready yet
        }
      }
    });
  }, [effectiveReelSlotHeight]);

  /** Slot height before immersive — restore on exit so feed paging matches chrome again. */
  const feedSlotHeightBeforeImmersiveRef = useRef(0);

  const exitReelImmersive = useCallback(() => {
    const backToNotifs = consumeReturnToNotifications();
    if (backToNotifs) {
      suppressNotificationSheet(false);
      requestOpenNotificationSheet();
    }
    clearReelTapTimeouts();
    setReelUserPaused(false);
    // Pin the exact reel the user was watching so exit layout/scroll thrash cannot jump the feed.
    const idx = lastPlayingIndexRef.current;
    const pinned =
      tabPostsRef.current[idx]?.id ??
      playingPostIdRef.current ??
      null;
    restoreFeedPostIdRef.current = pinned != null ? Number(pinned) : null;
    feedIgnoreViewabilityUntilRef.current = Date.now() + 450;
    const savedFeedH = feedSlotHeightBeforeImmersiveRef.current;
    if (savedFeedH > 0) {
      setReelSlotHeight(savedFeedH);
    }
    setHomeReelImmersiveActive(false);
    setReelImmersiveMode(false);
  }, [clearReelTapTimeouts]);

  const enterReelImmersiveAtPost = useCallback(
    (post: HomePost) => {
      if (!postHasViewableMedia(post)) return;
      const postId = Number(post.id);
      const targetKey = feedEntryIdentity(post);
      const feedIx = tabPostsRef.current.findIndex(
        (p) => feedEntryIdentity(p) === targetKey || Number(p.id) === postId
      );
      clearReelTapTimeouts();
      // Keep the already-mounted feed player going — unmute/play sync (no Audio mode reset here).
      setReelUserPaused(false);
      setIsReelMuted(false);
      setPlayingPostId(postId);
      if (feedIx >= 0) lastPlayingIndexRef.current = feedIx;
      restoreFeedPostIdRef.current = postId;
      prefetchPostMedia(post, { warmVideo: true });
      if (reelSlotHeight > 0) {
        feedSlotHeightBeforeImmersiveRef.current = reelSlotHeight;
      }
      // Optimistic fullscreen height so the first immersive frame fills the screen (no next-reel peek).
      setReelSlotHeight((prev) => Math.max(prev, windowHeight));
      feedIgnoreViewabilityUntilRef.current = Date.now() + 350;
      // Hide tab bar immediately so onLayout measures the full viewport on the same transition.
      setHomeReelImmersiveActive(true);
      setReelImmersiveMode(true);
    },
    [clearReelTapTimeouts, reelSlotHeight, windowHeight]
  );

  useEffect(() => {
    let cancelled = false;
    void readHomeFeedCache(user?.id ?? "anon").then((cached) => {
      if (cancelled || !cached?.length) return;
      // Never overwrite a fresher network paint — that remounts the active reel (blink).
      if (hasLoadedFeedFromNetworkRef.current) return;
      setPosts((prev) => (prev.length > 0 ? prev : cached));
      // Warm first images immediately so scroll feels Instagram-instant.
      for (const post of cached.slice(0, 3)) prefetchPostMedia(post, { warmVideo: false });
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const applyLocalLikesToPosts = useCallback(
    async (rows: HomePost[]) => {
      const localLikes = await getLocalLikeStateForPosts(
        localLikeViewerIdentity(user || {}),
        rows.map((p) => p.id)
      );
      return rows.map((p) => ({
        ...p,
        viewerHasLiked: !!p.viewerHasLiked || localLikes.likedPostIds.has(p.id),
        likesCount: token
          ? Number(p.likesCount || 0)
          : Math.max(Number(p.likesCount || 0), Number(localLikes.likesCountByPost[p.id] || 0))
      }));
    },
    [token, user]
  );

  const loadMoreFeed = useCallback(async () => {
    if (!feedHasMore || feedLoadMoreInFlightRef.current) return;
    const cursor = feedNextCursorRef.current;
    if (cursor == null) return;
    feedLoadMoreInFlightRef.current = true;
    setFeedLoadingMore(true);
    try {
      const page = await fetchHomePostsPage(token ?? null, { limit: HOME_FEED_PAGE_SIZE, cursor });
      if (!page.posts.length) {
        setFeedHasMore(false);
        return;
      }
      const withLikes = await applyLocalLikesToPosts(page.posts);
      setPosts((prev) => mergeHomeFeedPreservingOrder(withLikes, prev));
      feedNextCursorRef.current = page.hasMore ? page.nextCursor : null;
      setFeedHasMore(page.hasMore);
      void writeHomeFeedCache(mergeHomeFeedPreservingOrder(withLikes, postsRef.current), user?.id ?? "anon");
    } catch {
      // keep scroll position and existing items
    } finally {
      feedLoadMoreInFlightRef.current = false;
      setFeedLoadingMore(false);
    }
  }, [applyLocalLikesToPosts, feedHasMore, token]);

  const onFeedEndReached = useCallback(() => {
    void loadMoreFeed();
  }, [loadMoreFeed]);

  useEffect(() => {
    let cancelled = false;
    setDismissedHydrated(false);
    setDismissedPostIds([]);
    const key = dismissedPostsStorageKey(user?.id);
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(key);
        if (cancelled) return;
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const ids = parsed.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
            setDismissedPostIds(Array.from(new Set(ids)).slice(-400));
          }
        }
      } catch {
        if (!cancelled) setDismissedPostIds([]);
      } finally {
        if (!cancelled) setDismissedHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!dismissedHydrated) return;
    const key = dismissedPostsStorageKey(user?.id);
    void AsyncStorage.setItem(key, JSON.stringify(Array.from(new Set(dismissedPostIds)).slice(-400)));
  }, [user?.id, dismissedPostIds, dismissedHydrated]);

  useEffect(() => {
    let cancelled = false;
    setViewedStoriesHydrated(false);
    setViewedStoryIds(new Set());
    const key = viewedStoriesStorageKey(user?.id);
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(key);
        if (cancelled) return;
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const ids = parsed.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
            setViewedStoryIds(new Set(ids));
          }
        }
      } catch {
        if (!cancelled) setViewedStoryIds(new Set());
      } finally {
        if (!cancelled) setViewedStoriesHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!viewedStoriesHydrated) return;
    const key = viewedStoriesStorageKey(user?.id);
    void AsyncStorage.setItem(key, JSON.stringify(Array.from(viewedStoryIds).slice(-500)));
  }, [user?.id, viewedStoryIds, viewedStoriesHydrated]);

  useEffect(() => {
    setViewedStoryIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const story of stories) {
        if (story.viewed && !next.has(story.id)) {
          next.add(story.id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [stories]);

  useEffect(() => {
    return onStoryViewed((payload) => {
      const storyId = Number(payload?.storyId);
      if (!Number.isFinite(storyId) || storyId <= 0) return;
      markStoryIdsViewed([storyId]);
      setViewedStoryIds((prev) => {
        if (prev.has(storyId)) return prev;
        const next = new Set(prev);
        next.add(storyId);
        return next;
      });
      setStories((prev) => prev.map((story) => (story.id === storyId ? { ...story, viewed: true } : story)));
    });
  }, []);

  const showFriendsTab =
    socialNetworkHydrated && (followingUserIds.size > 0 || followerUserIds.size > 0);

  const visibleHomeTopTabs = useMemo(
    () => (showFriendsTab ? [...HOME_VISIBLE_TABS] : HOME_VISIBLE_TABS.filter((t) => t !== "Friends")),
    [showFriendsTab]
  );

  useEffect(() => {
    if (activeHomeTab === "Friends" && !showFriendsTab) {
      setActiveHomeTabRaw("Feed");
    }
  }, [activeHomeTab, showFriendsTab]);

  /** Dark, full-screen vertical reel surface for Feed, Friends, and Live tabs. */
  const isReelSurfaceTab = activeHomeTab === "Feed" || activeHomeTab === "Friends";
  const isLiveTab = activeHomeTab === "live";

  const feedKeepsScreenOn =
    canPlayMedia &&
    playingPostId != null &&
    (isReelSurfaceTab || reelImmersiveMode || isStoryOpen || isLiveTab);

  useEffect(() => {
    if (!feedKeepsScreenOn) {
      // Web throws if deactivate runs before activate finished (or wakeLock unsupported).
      void deactivateKeepAwake("feed-reels").catch(() => undefined);
      return;
    }
    void activateKeepAwakeAsync("feed-reels").catch(() => undefined);
    return () => {
      void deactivateKeepAwake("feed-reels").catch(() => undefined);
    };
  }, [feedKeepsScreenOn]);

  const openPostFromFeed = useCallback(
    (post: HomePost, opts?: { isolated?: boolean }) => {
      if (!postHasViewableMedia(post)) return;
      const targetKey = feedEntryIdentity(post);
      const feedIx = tabPosts.findIndex(
        (p) => feedEntryIdentity(p) === targetKey || Number(p.id) === Number(post.id)
      );
      if (opts?.isolated || feedIx < 0) {
        const list = dedupePostsById(tabPosts.filter((p) => postHasViewableMedia(p)));
        const ordered = list.length ? list : [post];
        const ix = ordered.findIndex((p) => p.id === post.id);
        setReelModalViewer({ posts: ordered, initialIndex: ix >= 0 ? ix : 0 });
        return;
      }
      enterReelImmersiveAtPost(post);
    },
    [enterReelImmersiveAtPost, tabPosts]
  );

  const openQueuedSharedPosts = useCallback(
    (queued: { posts: HomePost[]; initialIndex: number; returnToNotifications?: boolean }) => {
      if (!queued.posts.length) return;
      // Notifications / deep links: open in modal so the home feed players stay mounted (no reload on back).
      if (queued.returnToNotifications) {
        setReelModalViewer({
          posts: queued.posts,
          initialIndex: queued.initialIndex
        });
        return;
      }
      let posts = queued.posts;
      let initialIndex = queued.initialIndex;
      if (posts.length === 1) {
        const target = posts[0]!;
        const fromTab = dedupePostsById(tabPosts.filter((p) => postHasViewableMedia(p)));
        const fromAll = dedupePostsById(postsRef.current.filter((p) => postHasViewableMedia(p)));
        const feed = fromTab.length >= 2 ? fromTab : fromAll.length >= 2 ? fromAll : fromTab.length ? fromTab : fromAll;
        if (feed.length) {
          const ix = feed.findIndex((p) => Number(p.id) === Number(target.id));
          if (ix >= 0) {
            posts = feed;
            initialIndex = ix;
          } else {
            posts = dedupePostsById([target, ...feed]);
            initialIndex = 0;
          }
        }
      }
      const post = posts[initialIndex] ?? posts[0];
      if (!post) return;
      const feedIx = tabPosts.findIndex((p) => Number(p.id) === Number(post.id));
      if (feedIx >= 0) {
        enterReelImmersiveAtPost(post);
        return;
      }
      setReelModalViewer({ posts, initialIndex });
    },
    [enterReelImmersiveAtPost, tabPosts]
  );

  const handleJoinLivePost = useCallback(
    (postId: number) => {
      setActiveHomeTab("live");
      setLiveJoinPostId(postId);
      void (async () => {
        for (let attempt = 0; attempt < 4; attempt += 1) {
          try {
            const fresh = await fetchHomePosts(token ?? null);
            setPosts(fresh.posts);
            const target = findJoinableLivePost(fresh.posts, postId);
            if (target) {
              setWatchingLivePost(target);
              setLiveJoinPostId(null);
              return;
            }
          } catch {
            // Keep retrying briefly so join works after host connects.
          }
          if (attempt < 3) {
            await new Promise((resolve) => setTimeout(resolve, 700));
          }
        }
      })();
    },
    [token]
  );

  const openLiveStream = useCallback((post: HomePost) => {
    setWatchingLivePost(post);
  }, []);

  const activeLivePosts = useMemo(
    () => buildLiveFeed(visiblePosts, viewerUserId, followingUserIds),
    [visiblePosts, viewerUserId, followingUserIds]
  );
  const feedPollInFlightRef = useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      let delayTimer: ReturnType<typeof setTimeout> | null = null;
      const task = InteractionManager.runAfterInteractions(() => {
        delayTimer = setTimeout(() => {
          void refreshUser().catch(() => {});
        }, 2500);
      });
      return () => {
        task.cancel?.();
        if (delayTimer) clearTimeout(delayTimer);
      };
    }, [refreshUser, token])
  );

  useFocusEffect(
    useCallback(() => {
      if (!token || !appIsActive || user?.accountStatus === "deactivated") return;
      const mediaBusy = !!(reelImmersiveMode || reelModalViewer || watchingLivePost || playingPostId != null);
      // While a reel/live is playing, poll far less often so playback isn't fighting the network.
      const pollMs = mediaBusy ? 120_000 : 90_000;
      const poll = () => {
        if (feedPollInFlightRef.current) return;
        // Skip background refresh while the user is actively watching media.
        if (reelImmersiveMode || reelModalViewer || watchingLivePost || playingPostId != null) return;
        feedPollInFlightRef.current = true;
        void fetchHomePostsPage(token, { limit: HOME_FEED_PAGE_SIZE })
          .then(async (page) => {
            const withLikes = await applyLocalLikesToPosts(page.posts);
            setPosts((prev) => {
              // Replace first-page window from API; drop any leftover private authors not followed.
              const next = reconcileHomeFeedWithFirstPage(withLikes, prev).filter((p) => {
                if (!p.authorIsPrivate) return true;
                const uid = Number(p.userId);
                const me = Number(user?.id);
                if (Number.isFinite(me) && me > 0 && uid === me) return true;
                if (Number.isFinite(uid) && uid > 0 && followingUserIds.has(uid)) return true;
                return false;
              });
              void writeHomeFeedCache(next, user?.id ?? "anon");
              return next;
            });
          })
          .catch(() => {})
          .then(() => {
            feedPollInFlightRef.current = false;
          });
      };
      // First poll only when idle — avoid stacking with initial feed fetch + video warm.
      const startDelay = mediaBusy ? pollMs : 30_000;
      const startTimer = setTimeout(poll, startDelay);
      const timer = setInterval(poll, pollMs);
      return () => {
        clearTimeout(startTimer);
        clearInterval(timer);
      };
    }, [applyLocalLikesToPosts,followingUserIds, playingPostId, reelImmersiveMode, reelModalViewer, token, user?.accountStatus,user?.id, watchingLivePost])
  );

  /** Open post/reel in the same fullscreen viewer when user taps a share card in chat. */
  useFocusEffect(
    useCallback(() => {
      const pending = takePendingSharedPostViewer();
      if (pending) openQueuedSharedPosts(pending);
      const pendingLive = takePendingJoinLive();
      if (pendingLive?.postId) handleJoinLivePost(pendingLive.postId);
    }, [handleJoinLivePost, openQueuedSharedPosts])
  );

  useEffect(() => {
    const unsubscribe = subscribeOpenSharedPostsViewer(openQueuedSharedPosts);
    return () => {
      unsubscribe();
    };
  }, [openQueuedSharedPosts]);

  useEffect(() => subscribeJoinLive(handleJoinLivePost), [handleJoinLivePost]);

  const resolveLikerProfile = useCallback(
    (liker: PostLiker): PostLiker => {
      let userId = liker.userId;
      let userName = liker.userName;
      let avatarUrl = liker.avatarUrl;
      if (userId && socialAvatarsByUserId.has(userId)) {
        avatarUrl = avatarUrl || socialAvatarsByUserId.get(userId);
      }
      if (!userId) {
        const norm = normalizeIdentity(userName);
        const peer = followingSharePeers.find((p) => normalizeIdentity(p.name) === norm);
        if (peer) {
          userId = peer.id;
          userName = peer.name;
          avatarUrl = avatarUrl || socialAvatarsByUserId.get(peer.id);
        } else {
          const fromPost = postsRef.current.find((p) => normalizeIdentity(p.userName) === norm);
          if (fromPost?.userId) {
            userId = Number(fromPost.userId);
            userName = fromPost.userName || userName;
            avatarUrl = avatarUrl || fromPost.authorAvatarUrl || socialAvatarsByUserId.get(userId);
          }
        }
      }
      return { userId, userName, avatarUrl };
    },
    [followingSharePeers, socialAvatarsByUserId]
  );

  const openPostLikesSheet = useCallback(
    async (post: HomePost) => {
      const livePost = postsRef.current.find((p) => p.id === post.id) ?? post;
      if (!livePost.likesCount && !livePost.viewerHasLiked) return;
      setLikesSheetPost(livePost);
      setLikesSheetLoading(true);
      setLikesSheetUsers([]);
      const seenUserIds = new Set<number>();
      const seenNames = new Set<string>();
      const merged: PostLiker[] = [];
      const pushLiker = (raw: PostLiker | null) => {
        if (!raw) return;
        const liker = resolveLikerProfile(raw);
        const nameKey = normalizeIdentity(liker.userName);
        if (liker.userId) {
          if (seenUserIds.has(liker.userId)) return;
          seenUserIds.add(liker.userId);
          if (nameKey) seenNames.add(nameKey);
          merged.push(liker);
          return;
        }
        if (!nameKey || seenNames.has(nameKey)) return;
        seenNames.add(nameKey);
        merged.push(liker);
      };

      for (const row of livePost.recentLikers || []) {
        pushLiker(mapApiLikerToPostLiker(row));
      }

      const res = await fetchHomePostLikes(livePost.id, token ?? null);
      for (const row of res.likers || []) {
        pushLiker(mapApiLikerToPostLiker(row));
      }

      if (livePost.viewerHasLiked) {
        pushLiker(viewerAsPostLiker(user || {}));
      }

      for (const row of await getLikersFromLocalLikeMap(livePost.id)) {
        pushLiker(row);
      }
      for (const row of await getLikersFromLocalEngagementForPost(livePost.id)) {
        pushLiker(row);
      }

      if (token && merged.length === 0 && livePost.likesCount > 0) {
        try {
          const notif = await fetchSocialNotifications(token);
          for (const n of notif.postLikes || []) {
            if (n.type === "post_tag") continue;
            if (Number(n.postId) !== livePost.id) continue;
            pushLiker({
              userId: Number(n.actorId) || undefined,
              userName: String(n.actorName || "").trim() || "User",
              avatarUrl: n.actorId ? socialAvatarsByUserId.get(Number(n.actorId)) : undefined
            });
          }
        } catch {
          // ignore
        }
      }

      const apiLikers: HomePostLiker[] = merged.map((l) => ({
        userId: l.userId || 0,
        fullName: l.userName,
        username: l.userName,
        avatarUrl: l.avatarUrl
      }));

      setLikesSheetUsers(merged);
      setLikesSheetLoading(false);

      if (merged.length > 0) {
        setPosts((prev) =>
          prev.map((p) => (p.id === livePost.id ? { ...p, recentLikers: apiLikers } : p))
        );
      }
    },
    [token, user, resolveLikerProfile, socialAvatarsByUserId]
  );

  const triggerReelLikeBurst = useCallback((postId: number) => {
    setReelLikeBurstByPostId((prev) => ({ ...prev, [postId]: (prev[postId] || 0) + 1 }));
  }, []);


  useEffect(() => {
    if (tabPosts.length === 0) {
      setPlayingPostId(null);
      return;
    }
    setPlayingPostId((current) => {
      if (current != null && tabPosts.some((p) => p.id === current)) {
        const idx = tabPosts.findIndex((p) => p.id === current);
        if (idx >= 0) lastPlayingIndexRef.current = idx;
        return current;
      }
      // Prefer staying near the last watched index instead of jumping to post 1.
      const fallbackIdx = Math.max(0, Math.min(lastPlayingIndexRef.current, tabPosts.length - 1));
      lastPlayingIndexRef.current = fallbackIdx;
      return tabPosts[fallbackIdx]?.id ?? null;
    });
  }, [tabPosts]);

  const currentUserId = Number(user?.id);
  const currentUserStoryKeys = useMemo(() => {
    const keys = new Set<string>();
    const n = normalizeIdentity(user?.fullName || "");
    const u = normalizeIdentity(String(user?.username || "").replace(/^@+/, ""));
    if (n) keys.add(n);
    if (u) keys.add(u);
    return keys;
  }, [user?.fullName, user?.username]);

  const ownStories = useMemo(
    () => stories.filter((s) => storyViewerOwns(s, currentUserId, currentUserStoryKeys)),
    [currentUserId, currentUserStoryKeys, stories]
  );
  const followingNameKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const peer of followingSharePeers) {
      const n = normalizeIdentity(peer.name);
      if (n) keys.add(n);
    }
    return keys;
  }, [followingSharePeers]);

  const otherStories = useMemo(() => {
    if (!token) return [];
    // Instagram-style: only stories from people you follow (accepted), plus own (handled separately).
    return stories.filter(
      (s) =>
        !storyViewerOwns(s, currentUserId, currentUserStoryKeys) &&
        storyIsFromAcceptedFollow(s, followingUserIds, followingNameKeys)
    );
  }, [currentUserId, currentUserStoryKeys, followingNameKeys, followingUserIds, stories, token]);

  const avatarLookup = useMemo(
    () => buildAvatarLookup(posts, user, socialAvatarsByUserId),
    [posts, socialAvatarsByUserId, user]
  );

  const ownPlayableStories = useMemo(
    () => sortStoriesForPlayback(ownStories.filter((s) => storyHasMedia(s))),
    [ownStories]
  );

  const otherStoryGroups = useMemo(() => {
    const playable = otherStories.filter((s) => storyHasMedia(s));
    const byKey = new Map<string, HomeStory[]>();
    for (const s of playable) {
      const k = storyAuthorKey(s);
      const arr = byKey.get(k) ?? [];
      arr.push(s);
      byKey.set(k, arr);
    }
    const groups: OtherStoryGroup[] = [];
    for (const [key, list] of byKey) {
      const sorted = sortStoriesForPlayback(list);
      const head = sorted[0];
      const uid = Number(head.userId);
      const av = storyAuthorAvatarUri(head, user, avatarLookup, posts);
      groups.push({
        key,
        userId: Number.isFinite(uid) && uid > 0 ? uid : null,
        userName: head.userName,
        avatarLabel: head.avatarLabel,
        ...(av ? { avatarUrl: av } : {}),
        stories: sorted
      });
    }
    groups.sort((a, b) => {
      const aUnseen = groupHasUnseenStories(a, viewedStoryIds);
      const bUnseen = groupHasUnseenStories(b, viewedStoryIds);
      if (aUnseen !== bUnseen) return aUnseen ? -1 : 1;
      return storyTimeMs(b.stories[b.stories.length - 1]) - storyTimeMs(a.stories[a.stories.length - 1]);
    });
    return groups;
  }, [avatarLookup, otherStories, posts, user, viewedStoryIds]);

  const storyGroupsWithoutLive = useMemo(() => otherStoryGroups, [otherStoryGroups]);

  const activeStory = storyPlaybackQueue[activeStoryIndex];
  const activeStoryAvatarUri = activeStory ? storyAuthorAvatarUri(activeStory, user, avatarLookup, posts) : undefined;
  const activeStoryTimeLabel = activeStory ? formatStoryRelativeTime(activeStory.createdAt) : "";
  const isOwnActiveStory = !!activeStory && storyViewerOwns(activeStory, currentUserId, currentUserStoryKeys);

  const applyViewedStories = useCallback(
    (incoming: HomeStory[]) => incoming.map((story) => (viewedStoryIds.has(story.id) ? { ...story, viewed: true } : story)),
    [viewedStoryIds]
  );

  const closeStory = () => {
    setStoryOpen(false);
    setStoryPlaybackQueue([]);
    setStoryReplyDraft("");
    setStoryReplyBusy(false);
    setStoryLikeBusy(false);
    setStoryViewersOpen(false);
    setStoryViewers([]);
    setStoryViewersCount(0);
    setStoryViewersLikesCount(0);
    setStoryForwardBody(null);
    storyPausedRef.current = false;
    setStoryHoldPaused(false);
    storyAnimRef.current?.stop();
    progress.stopAnimation();
    progress.setValue(0);
  };

  const loadStoryViewers = useCallback(
    async (storyId: number) => {
      if (!token || !Number.isFinite(storyId) || storyId <= 0) {
        setStoryViewers([]);
        setStoryViewersCount(0);
        return;
      }
      setStoryViewersLoading(true);
      try {
        const data = await fetchHomeStoryViewers(token, storyId);
        setStoryViewers(Array.isArray(data.viewers) ? data.viewers : []);
        setStoryViewersCount(Number(data.count) || 0);
        setStoryViewersLikesCount(Number(data.likesCount) || 0);
      } catch {
        setStoryViewers([]);
        setStoryViewersCount(0);
        setStoryViewersLikesCount(0);
      } finally {
        setStoryViewersLoading(false);
      }
    },
    [token]
  );

  const confirmDeleteActiveStory = useCallback(() => {
    if (!token || !activeStory?.id || !isOwnActiveStory || storyDeleteBusy) return;
    const storyId = activeStory.id;
    const runDelete = async () => {
      setStoryDeleteBusy(true);
      try {
        await deleteHomeStory(token, storyId);
        setStories((prev) => prev.filter((s) => s.id !== storyId));
        setOptimisticStories((prev) => prev.filter((s) => s.id !== storyId));
        setStoryPlaybackQueue((prev) => {
          const next = prev.filter((s) => s.id !== storyId);
          if (!next.length) {
            requestAnimationFrame(() => closeStory());
            return [];
          }
          setActiveStoryIndex((idx) => Math.min(idx, next.length - 1));
          return next;
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Could not delete story.";
        if (Platform.OS === "web" && typeof window !== "undefined") window.alert(msg);
        else Alert.alert("Delete failed", msg);
      } finally {
        setStoryDeleteBusy(false);
      }
    };

    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (!window.confirm("Delete this story?")) return;
      void runDelete();
      return;
    }
    Alert.alert("Delete story", "Delete this story? This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void runDelete() }
    ]);
  }, [activeStory?.id, isOwnActiveStory, storyDeleteBusy, token]);

  const nextStory = () => {
    if (activeStoryIndex >= storyPlaybackQueue.length - 1) {
      closeStory();
      return;
    }
    storyPausedRef.current = false;
    setStoryHoldPaused(false);
    storyAnimRef.current?.stop();
    progress.stopAnimation();
    progress.setValue(0);
    setActiveStoryIndex((v) => v + 1);
  };

  const prevStory = () => {
    if (activeStoryIndex <= 0) return;
    storyPausedRef.current = false;
    setStoryHoldPaused(false);
    storyAnimRef.current?.stop();
    progress.stopAnimation();
    progress.setValue(0);
    setActiveStoryIndex((v) => v - 1);
  };

  nextStoryRef.current = nextStory;

  const STORY_SEGMENT_MS = 7000;
  const STORY_VIDEO_MAX_MS = 3 * 60 * 1000;
  /** Image stories use a fixed segment; video stories use the clip length once it's known. */
  const storySegmentMsRef = useRef(STORY_SEGMENT_MS);
  /** Video stories advance on playback end, not when the progress timer runs out. */
  const storyWaitsForVideoEndRef = useRef(false);
  const storyVideoTimingKnownRef = useRef(false);
  const storyAnimStartRef = useRef<{ at: number; from: number; remaining: number } | null>(null);
  const storyAdvanceTokenRef = useRef(0);

  const startStoryProgress = useCallback(
    (from = 0) => {
      progress.setValue(from);
      const remaining = Math.max(250, (1 - from) * storySegmentMsRef.current);
      storyAnimRef.current?.stop();
      const anim = Animated.timing(progress, {
        toValue: 1,
        duration: remaining,
        easing: Easing.linear,
        useNativeDriver: false
      });
      storyAnimRef.current = anim;
      storyAnimStartRef.current = { at: Date.now(), from, remaining };
      const token = storyAdvanceTokenRef.current;
      anim.start(({ finished }) => {
        if (!finished || storyPausedRef.current) return;
        if (!storyWaitsForVideoEndRef.current) {
          nextStoryRef.current();
          return;
        }
        // Safety net if the player never reports the end (stall / missing event).
        setTimeout(() => {
          if (storyAdvanceTokenRef.current === token && !storyPausedRef.current) nextStoryRef.current();
        }, 2500);
      });
    },
    [progress]
  );

  const onStoryVideoStatus = useCallback(
    (status: AppPlaybackStatus) => {
      if (!status.isLoaded) return;
      if (status.didJustFinish) {
        if (storyWaitsForVideoEndRef.current && !storyPausedRef.current) {
          storyWaitsForVideoEndRef.current = false;
          nextStoryRef.current();
        }
        return;
      }
      const dur = Number(status.durationMillis) || 0;
      if (dur <= 0) return;
      const segment = Math.min(dur, STORY_VIDEO_MAX_MS);
      const ratio = Math.min(0.995, Math.max(0, (Number(status.positionMillis) || 0) / segment));
      if (!storyVideoTimingKnownRef.current) {
        storyVideoTimingKnownRef.current = true;
        storySegmentMsRef.current = segment;
        storyWaitsForVideoEndRef.current = dur <= STORY_VIDEO_MAX_MS;
        if (!storyPausedRef.current) startStoryProgress(ratio);
        return;
      }
      if (storyPausedRef.current) return;
      // Keep the bar in sync with buffering stalls.
      const started = storyAnimStartRef.current;
      if (!started) return;
      const elapsed = Math.min(1, (Date.now() - started.at) / Math.max(1, started.remaining));
      const expected = started.from + elapsed * (1 - started.from);
      if (Math.abs(expected - ratio) * segment > 1200) startStoryProgress(ratio);
    },
    [startStoryProgress]
  );

  const pauseStoryHold = useCallback(() => {
    if (storyPausedRef.current) return;
    storyPausedRef.current = true;
    setStoryHoldPaused(true);
    storyAnimRef.current?.stop();
    progress.stopAnimation((value) => {
      storyProgressAtPauseRef.current = typeof value === "number" ? value : 0;
    });
  }, [progress]);

  const resumeStoryHold = useCallback(() => {
    if (!storyPausedRef.current) return;
    storyPausedRef.current = false;
    setStoryHoldPaused(false);
    startStoryProgress(storyProgressAtPauseRef.current);
  }, [startStoryProgress]);

  const sendStoryReply = useCallback(async () => {
    if (!token || !activeStory?.id || isOwnActiveStory || storyReplyBusy) return;
    const text = storyReplyDraft.trim();
    if (!text) return;
    setStoryReplyBusy(true);
    try {
      await replyToHomeStory(token, activeStory.id, text, {
        peerUserId: activeStory.userId,
        previewUrl: activeStory.imageUrl || null,
        imageUrl: activeStory.imageUrl || null,
        videoUrl: activeStory.videoUrl || null,
        userName: activeStory.userName
      });
      setStoryReplyDraft("");
      resumeStoryHold();
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Could not send reply.";
      if (Platform.OS === "web" && typeof window !== "undefined") window.alert(msg);
      else Alert.alert("Reply failed", msg);
    } finally {
      setStoryReplyBusy(false);
    }
  }, [activeStory, isOwnActiveStory, resumeStoryHold, storyReplyBusy, storyReplyDraft, token]);

  useEffect(() => {
    if (!activeStory?.id || !activeStory.viewerHasLiked) return;
    setStoryLikedIds((prev) => {
      if (prev.has(activeStory.id)) return prev;
      const next = new Set(prev);
      next.add(activeStory.id);
      return next;
    });
  }, [activeStory?.id, activeStory?.viewerHasLiked]);

  const toggleActiveStoryLike = useCallback(async () => {
    if (!token || !activeStory?.id || isOwnActiveStory || storyLikeBusy) return;
    const storyId = activeStory.id;
    const wasLiked = storyLikedIds.has(storyId);
    const setLiked = (liked: boolean) =>
      setStoryLikedIds((prev) => {
        const next = new Set(prev);
        if (liked) next.add(storyId);
        else next.delete(storyId);
        return next;
      });
    setLiked(!wasLiked);
    setStoryLikeBusy(true);
    try {
      if (wasLiked) await unlikeHomeStory(token, storyId);
      else await likeHomeStory(token, storyId);
      const patch = (s: HomeStory) => (s.id === storyId ? { ...s, viewerHasLiked: !wasLiked } : s);
      setStories((prev) => prev.map(patch));
      setStoryPlaybackQueue((prev) => prev.map(patch));
    } catch (error) {
      setLiked(wasLiked);
      const msg = error instanceof Error ? error.message : "Could not like story.";
      if (Platform.OS === "web" && typeof window !== "undefined") window.alert(msg);
      else Alert.alert("Like failed", msg);
    } finally {
      setStoryLikeBusy(false);
    }
  }, [activeStory, isOwnActiveStory, storyLikeBusy, storyLikedIds, token]);

  const openStoryForward = useCallback(() => {
    if (!activeStory?.id || activeStory.id <= 0) return;
    pauseStoryHold();
    setStoryForwardBody(
      buildStoryForwardDmBody({
        storyId: activeStory.id,
        ownerId: activeStory.userId ?? null,
        imageUrl: activeStory.imageUrl || null,
        videoUrl: activeStory.videoUrl || null,
        userName: activeStory.userName
      })
    );
  }, [activeStory, pauseStoryHold]);

  const closeStoryForward = useCallback(() => {
    setStoryForwardBody(null);
    if (isStoryOpen) resumeStoryHold();
  }, [isStoryOpen, resumeStoryHold]);

  const openStoryViewersSheet = useCallback(() => {
    if (!activeStory?.id || !isOwnActiveStory) return;
    pauseStoryHold();
    setStoryViewersOpen(true);
    void loadStoryViewers(activeStory.id);
  }, [activeStory?.id, isOwnActiveStory, loadStoryViewers, pauseStoryHold]);

  const closeStoryViewersSheet = useCallback(() => {
    setStoryViewersOpen(false);
    if (isStoryOpen) resumeStoryHold();
  }, [isStoryOpen, resumeStoryHold]);

  const activeStoryIsVideo = !!activeStory?.videoUrl;
  useEffect(() => {
    if (!isStoryOpen || storyPlaybackQueue.length === 0) return;
    storyPausedRef.current = false;
    setStoryHoldPaused(false);
    storyAdvanceTokenRef.current += 1;
    storySegmentMsRef.current = STORY_SEGMENT_MS;
    storyVideoTimingKnownRef.current = false;
    storyWaitsForVideoEndRef.current = activeStoryIsVideo;
    if (!activeStoryIsVideo) {
      startStoryProgress(0);
      return () => {
        storyAnimRef.current?.stop();
      };
    }
    storyAnimRef.current?.stop();
    progress.setValue(0);
    // Progress starts once the clip length is known; fall back to the default timer if it never loads.
    const fallback = setTimeout(() => {
      if (storyVideoTimingKnownRef.current) return;
      storyWaitsForVideoEndRef.current = false;
      if (!storyPausedRef.current) startStoryProgress(0);
    }, 10000);
    return () => {
      clearTimeout(fallback);
      storyAnimRef.current?.stop();
    };
  }, [isStoryOpen, activeStoryIndex, activeStoryIsVideo, storyPlaybackQueue.length, startStoryProgress, progress]);

  useEffect(() => {
    if (!optimisticStories.length) return;
    setStories((prev) => applyViewedStories(mergeStories(prev, optimisticStories)));
  }, [applyViewedStories, optimisticStories]);

  useEffect(() => {
    suggestionsLoadStartedRef.current = false;
    setSuggestedUsers([]);
    setSuggestedMutualByUserId({});
  }, [user?.id]);

  useEffect(() => {
    if (!activeStory?.id || !isStoryOpen) return;
    setViewedStoryIds((prev) => {
      if (prev.has(activeStory.id)) return prev;
      const next = new Set(prev);
      next.add(activeStory.id);
      return next;
    });
    markStoryIdsViewed([activeStory.id]);
    setStories((prev) => prev.map((s) => (s.id === activeStory.id ? { ...s, viewed: true } : s)));
  }, [activeStory?.id, isStoryOpen]);

  useEffect(() => {
    publishActiveStories(stories);
  }, [stories]);

  useEffect(() => {
    setStoryViewedIds(viewedStoryIds);
  }, [viewedStoryIds]);

  const postAuthorIdsKey = useMemo(() => {
    return [
      ...new Set(
        posts
          .map((p) => Number(p.userId))
          .filter((id) => Number.isFinite(id) && id > 0 && id !== currentUserId)
      )
    ]
      .slice(0, 80)
      .sort((a, b) => a - b)
      .join(",");
  }, [currentUserId, posts]);

  useEffect(() => {
    if (!token || !postAuthorIdsKey) return;
    const ids = postAuthorIdsKey.split(",").map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0);
    if (!ids.length) return;
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      void fetchActiveHomeStories(token, ids)
        .then((data) => {
          if (cancelled) return;
          const rows = (data.stories || []).map((s) => normalizeStoryRow(s as HomeStory & Record<string, unknown>));
          if (!rows.length) return;
          publishActiveStories(rows);
          setStories((prev) => applyViewedStories(mergeStories(prev, rows)));
        })
        .catch(() => {});
    });
    return () => {
      cancelled = true;
      task.cancel?.();
    };
  }, [applyViewedStories, postAuthorIdsKey, token]);

  const openUserStoriesRequest = useCallback(
    async (req: OpenUserStoriesRequest) => {
      navigateToHome();
      const uid = Number(req.userId);
      let queue =
        (req.stories && req.stories.length
          ? req.stories.map((s) => normalizeStoryRow(s as HomeStory & Record<string, unknown>))
          : getStoriesForUser(uid, req.userName || undefined)
        ).filter((s) => storyHasMedia(s));

      if (!queue.length && token && Number.isFinite(uid) && uid > 0) {
        try {
          const data = await fetchHomeStoriesForUser(token, uid);
          const rows = (data.stories || []).map((s) => normalizeStoryRow(s as HomeStory & Record<string, unknown>));
          publishActiveStories(rows);
          setStories((prev) => applyViewedStories(mergeStories(prev, rows)));
          queue = rows.filter((s) => storyHasMedia(s));
        } catch {
          return;
        }
      }

      queue = sortStoriesForPlayback(queue);
      if (!queue.length) {
        if (req.preferredStoryId) {
          if (Platform.OS === "web" && typeof window !== "undefined") {
            window.alert("This story is no longer available.");
          } else {
            Alert.alert("Story unavailable", "This story is no longer available.");
          }
        }
        return;
      }
      const preferredId = Number(req.preferredStoryId);
      let startIndex = 0;
      if (Number.isFinite(preferredId) && preferredId > 0) {
        const idx = queue.findIndex((s) => Number(s.id) === preferredId);
        if (idx < 0) {
          if (Platform.OS === "web" && typeof window !== "undefined") {
            window.alert("This story is no longer available.");
          } else {
            Alert.alert("Story unavailable", "This story is no longer available.");
          }
          return;
        }
        startIndex = idx;
      }
      setStoryPlaybackQueue(queue);
      setActiveStoryIndex(startIndex);
      setStoryOpen(true);
    },
    [applyViewedStories, token]
  );

  useEffect(() => {
    const pending = takePendingOpenUserStories();
    if (pending) void openUserStoriesRequest(pending);
    return subscribeOpenUserStories((req) => {
      void openUserStoriesRequest(req);
    });
  }, [openUserStoriesRequest]);

  useFocusEffect(
    useCallback(() => {
      const pending = takePendingOpenUserStories();
      if (pending) void openUserStoriesRequest(pending);
    }, [openUserStoriesRequest])
  );

  useEffect(() => {
    if (!isStoryOpen || !activeStory?.id || !token) return;
    setStoryReplyDraft("");
    setStoryViewersOpen(false);
    if (isOwnActiveStory) {
      void loadStoryViewers(activeStory.id);
      return;
    }
    void markHomeStoryViewed(token, activeStory.id).catch(() => {});
  }, [activeStory?.id, isOwnActiveStory, isStoryOpen, loadStoryViewers, token]);

  useEffect(() => {
    if (user?.accountStatus === "deactivated") {
      setPosts([]);
      void clearHomeFeedCache(user?.id);
      return;
    }
    let mounted = true;
    const finishPullRefreshTask = () => {
      if (refreshPendingRef.current <= 0) return;
      refreshPendingRef.current -= 1;
      if (refreshPendingRef.current <= 0) setIsPullRefreshing(false);
    };
    const loadPosts = async () => {
      const pending = takePendingFeedPost?.();
      if (pending && isLivePost(pending) && (pending.liveStatus === "ended" || pending.videoUrl)) {
        setPosts((prev) => prev.map((p) => (p.id === pending.id ? { ...p, ...pending, liveStatus: "ended" as const } : p)));
      }
      // New create: show at top immediately and reshuffle tab order like pull-to-refresh.
      if (pending && !(isLivePost(pending) && (pending.liveStatus === "ended" || pending.videoUrl))) {
        setPosts((prev) => applyPendingHomePost(prev, pending));
        setFeedShuffleSeed(Date.now());
      }
      try {
        const data = await fetchHomePostsPage(token ?? null, { limit: HOME_FEED_PAGE_SIZE });
        if (!mounted) return;
        feedNextCursorRef.current = data.hasMore ? data.nextCursor : null;
        setFeedHasMore(data.hasMore);
        const merged = applyPendingHomePost(data.posts, pending);
        const isPullRefresh = refreshPendingRef.current > 0;
        // Paint network rows immediately (IG-style); hydrate local likes after.
        // If cache already painted the feed, merge in place so the playing reel does not remount.
        // Full replace only on pull-to-refresh or a newly created post.
        const shouldPreserveExistingOrder =
          !pending && !isPullRefresh && postsRef.current.length > 0;
        // Reconcile (not merge) so soft-deleted posts drop out of the first-page window.
        const painted = shouldPreserveExistingOrder
          ? reconcileHomeFeedWithFirstPage(merged, postsRef.current)
          : merged;
        setPosts(painted);
        hasLoadedFeedFromNetworkRef.current = true;
        for (const post of painted.slice(0, 3)) prefetchPostMedia(post, { warmVideo: false });
        void writeHomeFeedCache(painted, user?.id ?? "anon");

        void applyLocalLikesToPosts(painted).then((withLikes) => {
          if (!mounted) return;
          setPosts((prev) => {
            // Keep scroll order; only overlay like state from this page.
            const likeById = new Map(withLikes.map((p) => [p.id, p]));
            return prev.map((p) => {
              const next = likeById.get(p.id);
              if (!next) return p;
              return {
                ...p,
                viewerHasLiked: next.viewerHasLiked,
                likesCount: next.likesCount
              };
            });
          });
        });
      } catch {
        if (!mounted) return;
        if (!postsRef.current.length) setPosts([]);
      }
    };

    const loadStories = async () => {
      try {
        const data = await fetchHomeStories(token);
        if (!mounted) return;
        const remoteRows = (data.stories || []).map((s) => normalizeStoryRow(s as HomeStory & Record<string, unknown>));
        setStories(applyViewedStories(mergeStories(remoteRows, optimisticStoriesRef.current)));
      } catch {
        if (!mounted) return;
        setStories(applyViewedStories(mergeStories([], optimisticStoriesRef.current)));
      }
    };

    const loadReposts = async () => {
      if (!token) {
        if (mounted) setRepostFeedItems([]);
        return;
      }
      try {
        const repostData = await fetchRepostFeed(token);
        if (mounted) setRepostFeedItems(repostData.posts || []);
      } catch {
        if (mounted) setRepostFeedItems([]);
      }
    };

    void (async () => {
      try {
        // Paint the feed first — stories/reposts can wait so Home feels snappy.
        await loadPosts();
      } finally {
        if (mounted) finishPullRefreshTask();
      }
      if (!mounted) return;
      InteractionManager.runAfterInteractions(() => {
        void Promise.all([loadStories(), loadReposts()]);
      });
    })();
    return () => {
      mounted = false;
    };
  }, [manualRefreshToken, refreshToken, token, user?.accountStatus, user?.id, takePendingFeedPost, applyLocalLikesToPosts]);

  const relationshipAuthorKey = useMemo(() => {
    if (!user?.id) return "";
    return [
      ...new Set(
        posts
          .map((p) => Number(p.userId))
          .filter((v) => Number.isFinite(v) && v > 0 && v !== user.id)
      )
    ]
      .sort((a, b) => a - b)
      .join(",");
  }, [posts, user?.id]);

  useEffect(() => {
    let mounted = true;
    if (!token || !user?.id) {
      setRelationships({});
      return;
    }
    const targetIds = relationshipAuthorKey
      ? relationshipAuthorKey.split(",").map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0)
      : [];
    if (!targetIds.length) {
      setRelationships({});
      return;
    }
    const task = InteractionManager.runAfterInteractions(() => {
      void (async () => {
        try {
          const data = await fetchRelationships(token, targetIds);
          if (!mounted) return;
          setRelationships(data.relationships || {});
        } catch {
          if (!mounted) return;
          setRelationships({});
        }
      })();
    });
    return () => {
      mounted = false;
      task.cancel?.();
    };
  }, [relationshipAuthorKey, token, user?.id]);

  /** Populates the set of user ids the current user follows — used by the Friends tab to show reels from those users. */
  useEffect(() => {
    let mounted = true;
    const resetSocialNetwork = () => {
      setFollowingUserIds(new Set());
      setFollowerUserIds(new Set());
      setFollowingSharePeers([]);
      setSocialAvatarsByUserId(new Map());
      setSocialNetworkHydrated(true);
    };
    if (!token || !user?.id) {
      resetSocialNetwork();
      return;
    }
    const task = InteractionManager.runAfterInteractions(() => {
      void (async () => {
      try {
        const [network, localNetwork] = await Promise.all([
          fetchSocialNetwork(token, Number(user.id)),
          getLocalFollowNetworkByIdentity({
            name: user.fullName || "",
            key: user.email || String(user.id)
          })
        ]);
        if (!mounted) return;
        const followingIds = new Set<number>();
        const followerIds = new Set<number>();
        const peers: Array<{ id: number; name: string; avatarUrl?: string | null }> = [];
        const avatarMap = new Map<number, string>();
        const rememberAvatar = (person: { key?: string; avatarUrl?: string | null }) => {
          const raw = String(person.key || "").trim();
          const uid = /^\d+$/.test(raw) ? Number(raw) : NaN;
          const av = typeof person.avatarUrl === "string" ? person.avatarUrl.trim() : "";
          if (Number.isFinite(uid) && uid > 0 && av) avatarMap.set(uid, av);
          return uid;
        };
        const mergedFollowing = [...(network.following || []), ...(localNetwork.following || [])];
        const mergedFollowers = [...(network.followers || []), ...(localNetwork.followers || [])];
        const seenFollowing = new Set<number>();
        for (const person of mergedFollowing) {
          const uid = rememberAvatar(person);
          if (Number.isFinite(uid) && uid > 0 && !seenFollowing.has(uid)) {
            seenFollowing.add(uid);
            followingIds.add(uid);
            const name = String(person.name || "").trim();
            if (name) {
              peers.push({
                id: uid,
                name,
                avatarUrl: avatarMap.get(uid) || (typeof person.avatarUrl === "string" ? person.avatarUrl : null)
              });
            }
          }
        }
        for (const person of mergedFollowers) {
          const uid = rememberAvatar(person);
          if (Number.isFinite(uid) && uid > 0) followerIds.add(uid);
        }
        setFollowingUserIds(followingIds);
        setFollowerUserIds(followerIds);
        setFollowingSharePeers(peers);
        setSocialAvatarsByUserId(avatarMap);
        setSocialNetworkHydrated(true);
      } catch {
        if (!mounted) return;
        resetSocialNetwork();
      }
      })();
    });
    return () => {
      mounted = false;
      task.cancel?.();
    };
  }, [token, user?.id, refreshToken]);

  useEffect(() => {
    if (!reelImmersiveMode || !token || suggestionsLoadStartedRef.current) return;
    if (!socialNetworkHydrated) return;
    suggestionsLoadStartedRef.current = true;
    let mounted = true;
    void (async () => {
      try {
        const data = await fetchUsers(token, { limit: 30 });
        if (!mounted) return;
        const myId = Number(user?.id) || 0;
        const alreadyConnected = new Set([...followingUserIds, ...followerUserIds, myId]);
        const candidates = (data.users || []).filter(
          (u) =>
            u.id !== myId &&
            !alreadyConnected.has(u.id) &&
            u.viewerStatus !== "accepted" &&
            u.viewerStatus !== "pending"
        );
        const slice = candidates.slice(0, 20);
        const ids = slice.map((u) => u.id);
        let connections: Record<number, MutualConnectionInfo> = {};
        try {
          const mutualRes = await fetchMutualConnections(token, ids);
          connections = mutualRes.connections || {};
        } catch {
          connections = {};
        }
        const sorted = [...slice].sort((a, b) => {
          const aConn = connections[a.id];
          const bConn = connections[b.id];
          const aScore =
            (aConn?.mutualCount ?? 0) * 10 + (aConn?.followsYou ? 5 : 0) + (followerUserIds.has(a.id) ? 1 : 0);
          const bScore =
            (bConn?.mutualCount ?? 0) * 10 + (bConn?.followsYou ? 5 : 0) + (followerUserIds.has(b.id) ? 1 : 0);
          return bScore - aScore;
        });
        if (!mounted) return;
        setSuggestedMutualByUserId(connections);
        setSuggestedUsers(sorted.slice(0, 20));
      } catch {
        if (mounted) {
          setSuggestedUsers([]);
          setSuggestedMutualByUserId({});
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [reelImmersiveMode, token, socialNetworkHydrated, followingUserIds, followerUserIds, user?.id]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!user?.fullName) {
        if (mounted) setLegacyRelationshipByName({});
        return;
      }
      const names = [...new Set(posts.map((p) => normalizeIdentity(p.userName)).filter(Boolean))];
      if (!names.length) {
        if (mounted) setLegacyRelationshipByName({});
        return;
      }
      const map = await getLocalRelationshipMapByNames(
        { name: user.fullName, key: user.email || String(user.id || "") },
        names
      );
      if (!mounted) return;
      setLegacyRelationshipByName(map);
      setLegacyFollowStateByName((prev) => {
        const next = { ...prev };
        for (const name of Object.keys(map)) {
          if (!next[name] || next[name] === "none") next[name] = map[name].viewerStatus;
        }
        return next;
      });
    })();
    return () => {
      mounted = false;
    };
  }, [posts, user?.email, user?.fullName, user?.id]);

  const toggleFollow = useCallback(
    async (targetUserId: number | null, postUserName: string, currentStatus: "none" | "pending" | "accepted") => {
      const legacyKey = normalizeIdentity(postUserName);
      if (currentStatus === "accepted") {
        if (!targetUserId) {
          await removeLocalFollowByIdentity(
            { name: user?.fullName || "Farmer", key: user?.email || String(user?.id || "") },
            { name: postUserName || "Farmer" }
          );
          setLegacyFollowStateByName((prev) => ({ ...prev, [legacyKey]: "none" }));
          setLegacyRelationshipByName((prev) => ({
        ...prev,
            [legacyKey]: { ...(prev[legacyKey] || { canFollowBack: false }), viewerStatus: "none", canFollowBack: true }
          }));
          return;
        }
        if (!token || followBusyByUserId[targetUserId]) return;
        setFollowBusyByUserId((prev) => ({ ...prev, [targetUserId]: true }));
        try {
          await unfollowUser(token, targetUserId);
          setFollowingUserIds((prev) => {
            if (!prev.has(targetUserId)) return prev;
            const next = new Set(prev);
            next.delete(targetUserId);
            return next;
          });
          setFollowingSharePeers((prev) => prev.filter((p) => p.id !== targetUserId));
          setRelationships((prev) => ({
            ...prev,
            [targetUserId]: {
              ...(prev[targetUserId] || { reverseStatus: "none", canFollowBack: false }),
              viewerStatus: "none",
              canFollowBack: !!prev[targetUserId]?.canFollowBack
            }
          }));
          void removeLocalFollowByIdentity(
            { name: user?.fullName || "Farmer", key: user?.email || String(user?.id || "") },
            { name: postUserName || "Farmer", key: String(targetUserId) }
          );
        } catch {
          // If backend route is unavailable on hosted env, keep UI stable.
          setRelationships((prev) => ({
            ...prev,
            [targetUserId]: {
              ...(prev[targetUserId] || { reverseStatus: "none", canFollowBack: false }),
              viewerStatus: "none",
              canFollowBack: !!prev[targetUserId]?.canFollowBack
            }
          }));
        } finally {
          setFollowBusyByUserId((prev) => ({ ...prev, [targetUserId]: false }));
        }
        return;
      }
      if (!targetUserId) {
        await sendLocalFollowRequestByIdentity(
          { name: user?.fullName || "Farmer", key: user?.email || String(user?.id || "") },
          { name: postUserName || "Farmer", key: undefined }
        );
        setLegacyFollowStateByName((prev) => ({ ...prev, [legacyKey]: prev[legacyKey] === "accepted" ? "accepted" : "pending" }));
        return;
      }
      if (!token || followBusyByUserId[targetUserId]) return;
      setFollowBusyByUserId((prev) => ({ ...prev, [targetUserId]: true }));
      try {
        const data = await sendFollowRequest(token, targetUserId);
        const nextStatus =
          data.follow.status === "accepted" ? "accepted" : data.follow.status === "pending" ? "pending" : "none";
        if (nextStatus === "accepted") {
          setFollowingUserIds((prev) => new Set(prev).add(targetUserId));
          void upsertLocalAcceptedFollowByIdentity(
            { name: user?.fullName || "Farmer", key: user?.email || String(user?.id || "") },
            { name: postUserName || "Farmer", key: String(targetUserId) }
          );
        }
        setRelationships((prev) => ({
          ...prev,
          [targetUserId]: {
            ...(prev[targetUserId] || { reverseStatus: "none", canFollowBack: false }),
            viewerStatus: nextStatus,
            canFollowBack: false
          }
        }));
        setLegacyFollowStateByName((prev) => ({ ...prev, [legacyKey]: nextStatus }));
        setLegacyRelationshipByName((prev) => ({
          ...prev,
          [legacyKey]: {
            ...(prev[legacyKey] || { canFollowBack: false }),
            viewerStatus: nextStatus,
            canFollowBack: false
          }
        }));
        if (nextStatus === "pending") {
          await sendLocalFollowRequestByIdentity(
            { name: user?.fullName || "Farmer", key: user?.email || String(user?.id || "") },
            { name: postUserName || "Farmer", key: String(targetUserId) }
          );
        }
      } catch (error: any) {
        Alert.alert(t("followFailed"), error?.message || t("followFailedMessage"));
      } finally {
        setFollowBusyByUserId((prev) => ({ ...prev, [targetUserId]: false }));
      }
    },
    [followBusyByUserId, token, user?.email, user?.fullName, user?.id]
  );

  const handleFollowSuggested = useCallback(async (targetUserId: number) => {
    if (!token || suggestedFollowBusy[targetUserId]) return;
    setSuggestedFollowBusy((prev) => ({ ...prev, [targetUserId]: true }));
    try {
      await sendFollowRequest(token, targetUserId);
      setSuggestedFollowDone((prev) => new Set(prev).add(targetUserId));
    } catch {}
    setSuggestedFollowBusy((prev) => ({ ...prev, [targetUserId]: false }));
  }, [token, suggestedFollowBusy]);

  const handleDismissSuggested = useCallback((targetUserId: number) => {
    setSuggestedDismissed((prev) => new Set(prev).add(targetUserId));
  }, []);

  const visibleSuggestedUsers = useMemo(
    () => suggestedUsers.filter((u) => !suggestedDismissed.has(u.id)).slice(0, 20),
    [suggestedUsers, suggestedDismissed]
  );

  const hasFriendNetwork = useMemo(
    () => followingUserIds.size + followerUserIds.size > 0,
    [followerUserIds, followingUserIds]
  );


  const openSuggestedProfile = useCallback((person: UserSearchRecord) => {
    navigateToPublicProfile({
      userId: person.id,
      userName: person.fullName || person.username || "User",
      avatarUrl: person.avatarUrl || undefined
    });
  }, []);

  useEffect(() => {
    setExpandedReplyThreads({});
  }, [activeCommentsPost?.id]);

  useEffect(() => {
    if (!activeCommentsPost) setReplyingTo(null);
  }, [activeCommentsPost]);

  const openCommentsForPost = useCallback(
    (post: HomePost) => {
      setActiveCommentsPost(post);
      setReplyingTo(null);
      setExpandedReplyThreads({});
      const reqKey = ++commentsFetchSeqRef.current;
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
        const merged = mergeRemoteAndLocalComments(remote, localRows);
        setCommentsByPost((prev) => ({ ...prev, [post.id]: merged }));
      })();
    },
    [token]
  );

  const onReelMomentumEnd = useCallback(
    (offsetY: number) => {
      // Ignore scroll math while chrome/slot height is settling after immersive enter/exit.
      if (Date.now() < feedIgnoreViewabilityUntilRef.current) return;
      const slotH = effectiveReelSlotHeight;
      if (slotH <= 0 || tabPosts.length === 0) return;
      const index = Math.max(0, Math.min(tabPosts.length - 1, Math.round(offsetY / slotH)));
      const post = tabPosts[index];
      lastPlayingIndexRef.current = index;
      const nextId = post?.id ?? null;
      setPlayingPostId((cur) => (cur === nextId ? cur : nextId));
      if (post) {
        prefetchPostMedia(post);
        prefetchUpcomingPosts(tabPosts, index, 1);
      }
    },
    [effectiveReelSlotHeight, tabPosts]
  );

  const onReelStatusUpdate = useCallback((postId: number, status: AppPlaybackStatus) => {
    if (!status.isLoaded) return;
    setReelProgress(
      postId,
      Number(status.positionMillis || 0),
      Math.max(1, Number(status.durationMillis || 0))
    );
  }, []);

  useEffect(() => {
    if (playingPostId == null) return;
    const keep = new Set<number>([playingPostId]);
    const activeIdx = tabPosts.findIndex((p) => p.id === playingPostId);
    if (activeIdx > 0) keep.add(tabPosts[activeIdx - 1]!.id);
    if (activeIdx >= 0 && activeIdx < tabPosts.length - 1) keep.add(tabPosts[activeIdx + 1]!.id);
    pruneReelProgress(keep);
    const activeIds = new Set(tabPosts.map((p) => p.id));
    activeIds.add(playingPostId);
    for (const id of Object.keys(reelVideoHandlesRef.current)) {
      if (!activeIds.has(Number(id))) {
        delete reelVideoHandlesRef.current[Number(id)];
      }
    }
  }, [playingPostId, tabPosts]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const existing = reelBackgroundMusicRef.current;
      if (existing) {
        try {
          await existing.sound.unloadAsync();
        } catch {
          //
        }
        reelBackgroundMusicRef.current = null;
        setActiveReelMusicPostId((cur) => (cur === existing.postId ? null : cur));
      }
      if (playingPostId == null || !canPlayMedia) return;
      const post =
        postsRef.current.find((p) => p.id === playingPostId) ?? reelModalViewer?.posts.find((p) => p.id === playingPostId);
      const musicUrl = post?.musicAudioUrl?.trim();
      if (!musicUrl) return;
      try {
        const { sound } = await Audio.Sound.createAsync(
          { uri: musicUrl },
          { shouldPlay: !isReelMuted, isLooping: true, volume: 1, isMuted: false }
        );
        if (cancelled) {
          await sound.unloadAsync();
          return;
        }
        reelBackgroundMusicRef.current = { postId: playingPostId, sound };
        setActiveReelMusicPostId(playingPostId);
      } catch {
        setActiveReelMusicPostId((cur) => (cur === playingPostId ? null : cur));
      }
    };
    void run();
    return () => {
      cancelled = true;
      const cur = reelBackgroundMusicRef.current;
      if (cur) {
        void cur.sound.unloadAsync();
        reelBackgroundMusicRef.current = null;
      }
      setActiveReelMusicPostId(null);
    };
  }, [canPlayMedia, isReelMuted, playingPostId, reelModalViewer]);

  useEffect(() => {
    const cur = reelBackgroundMusicRef.current;
    if (!cur) return;
    if (isReelMuted) {
      void cur.sound.pauseAsync().catch(() => {});
    } else {
      void cur.sound.playAsync().catch(() => {});
    }
  }, [isReelMuted]);

  useEffect(() => {
    const prev = lastActiveReelIdRef.current;
    const next = playingPostId;
    if (prev != null && prev !== next) {
      const cur = getReelProgress(prev);
      if (cur && cur.position !== 0) setReelProgress(prev, 0, cur.duration);
      void reelVideoHandlesRef.current[prev]?.seekToRatio(0);
    }
    lastActiveReelIdRef.current = next ?? null;
  }, [playingPostId]);

  const onCopyPostLink = useCallback(
    async (post: HomePost) => {
      try {
        await Clipboard.setStringAsync(buildPostShareLink(post));
        setActiveReelOptionsPost(null);
        Alert.alert(t("copied"), t("copiedPostLink"));
      } catch {
        Alert.alert(t("copyFailedTitle"), t("copyFailed"));
      }
    },
    [t]
  );

  const onAddReelToStory = useCallback(
    (post: HomePost) => {
      const hasMedia = !!(post.videoUrl || post.imageUrl || post.imageUrls?.length);
      if (!hasMedia) {
        Alert.alert(t("noMediaTitle"), t("noMediaStory"));
        return;
      }
      setReelStoryComposerPost(post);
    },
    [t]
  );

  const publishReelStory = useCallback(
    async (post: HomePost, creativeMeta: StoryCreativeMeta) => {
      const image = post.imageUrl || post.imageUrls?.[0] || null;
      const media = post.videoUrl ? { videoUrl: post.videoUrl } : image ? { imageUrl: image } : null;
      if (!media) {
        Alert.alert(t("noMediaTitle"), t("noMediaStory"));
        return;
      }
      setReelStoryComposerPost(null);
      const optimistic: HomeStory = normalizeStoryRow({
        id: Date.now() * -1,
        userId: Number(user?.id) || undefined,
        userName: user?.fullName || "You",
        district: post.location || "My Farm",
        avatarLabel: (user?.fullName || "U").charAt(0).toUpperCase(),
        avatarUrl: user?.avatarUrl,
        hasNew: true,
        viewed: false,
        ...media,
        creativeMeta,
        createdAt: new Date().toISOString()
      });
      setOptimisticStories((prev) => [optimistic, ...prev].slice(0, 20));
      setStories((prev) => applyViewedStories(mergeStories(prev, [optimistic])));
      try {
        const created = await createHomeStory({
          userName: user?.fullName || "You",
          district: post.location || "My Farm",
          ...media,
          creativeMeta
        }, token ?? null);
        const normalizedCreated = normalizeStoryRow(created.story as HomeStory & Record<string, unknown>);
        const serverStory: HomeStory = {
          ...normalizedCreated,
          videoUrl: normalizedCreated.videoUrl || optimistic.videoUrl,
          imageUrl: normalizedCreated.imageUrl || optimistic.imageUrl,
          creativeMeta: normalizedCreated.creativeMeta || creativeMeta,
          createdAt: normalizedCreated.createdAt || optimistic.createdAt
        };
        setOptimisticStories((prev) =>
          [serverStory, ...prev.filter((s) => Number(s.id) !== Number(optimistic.id) && Number(s.id) !== Number(serverStory.id))].slice(0, 20)
        );
        setStories((prev) => applyViewedStories(mergeStories([serverStory, ...prev], [])));
        Alert.alert(t("addedTitle"), t("addedToStory"));
      } catch {
        setOptimisticStories((prev) => prev.filter((s) => Number(s.id) !== Number(optimistic.id)));
        setStories((prev) => prev.filter((s) => Number(s.id) !== Number(optimistic.id)));
        Alert.alert(t("addToStory"), "Could not add to your story. Please try again.");
      }
    },
    [applyViewedStories, token, user?.avatarUrl, user?.fullName, user?.id, t]
  );

  const readPostEngagement = useCallback((postId: number, fallback?: HomePost) => {
    const fromOpen = reelModalViewer?.posts.find((p) => p.id === postId);
    const fromFeed = postsRef.current.find((p) => p.id === postId);
    const p = fromOpen || fromFeed || fallback;
    const liked = !!(postLikedByIdRef.current[postId] ?? p?.viewerHasLiked);
    const count = Math.max(0, Number(p?.likesCount) || 0);
    return { liked, count };
  }, [reelModalViewer?.posts]);

  const updatePostById = useCallback((postId: number, updater: (p: HomePost) => HomePost) => {
    setPosts((prev) => prev.map((p) => (p.id === postId ? updater(p) : p)));
    setReelModalViewer((open) => {
      if (!open?.posts.some((p) => p.id === postId)) return open;
      return { ...open, posts: open.posts.map((p) => (p.id === postId ? updater(p) : p)) };
    });
  }, []);

  const togglePostLike = useCallback(
    async (post: HomePost) => {
      const postId = post.id;
      if (likeToggleInFlightRef.current[postId]) return;
      likeToggleInFlightRef.current[postId] = true;
      const { liked: likedNow, count: countNow } = readPostEngagement(postId, post);
      const nextLiked = !likedNow;
      const prevSnapshot = { liked: likedNow, count: countNow };
      const normalizedPostName = normalizeIdentity(post.userName);
      const normalizedCurrentUserName = normalizeIdentity(user?.fullName || "");
      const postUserId = Number(post.userId);
      const isOwnPost =
        (postUserId > 0 && postUserId === Number(user?.id)) ||
        (!postUserId && normalizedPostName && normalizedPostName === normalizedCurrentUserName);

      const applyOptimistic = () => {
        updatePostById(post.id, (p) => ({
          ...p,
          viewerHasLiked: nextLiked,
          likesCount: Math.max(0, p.likesCount + (nextLiked ? 1 : -1))
        }));
        postLikedByIdRef.current = { ...postLikedByIdRef.current, [post.id]: nextLiked };
      };

      const revert = () => {
        updatePostById(post.id, (p) => ({
          ...p,
          viewerHasLiked: prevSnapshot.liked,
          likesCount: prevSnapshot.count
        }));
        postLikedByIdRef.current = { ...postLikedByIdRef.current, [post.id]: prevSnapshot.liked };
      };

      applyOptimistic();
      void setLocalPostLikedByIdentity(
        post.id,
        localLikeViewerIdentity(user || {}),
        nextLiked
      ).then((localResult) => {
        updatePostById(post.id, (p) => ({
          ...p,
          viewerHasLiked: localResult.liked
        }));
        postLikedByIdRef.current = { ...postLikedByIdRef.current, [post.id]: localResult.liked };
      });

      if (!token) {
        if (nextLiked && !isOwnPost) {
          await appendLocalEngagementNotification({
            type: "post_like",
            actorName: user?.fullName || "Someone",
            recipientDisplayName: post.userName,
            postId: post.id,
            isReel: !!post.videoUrl,
            ...localEngagementPostPreview(post)
          });
        }
        likeToggleInFlightRef.current[post.id] = false;
        return;
      }

      setLikeBusyByPostId((prev) => ({ ...prev, [post.id]: true }));
      try {
        const res = nextLiked ? await likeHomePost(token, post.id) : await unlikeHomePost(token, post.id);
        const me = viewerAsPostLiker(user || {});
        updatePostById(post.id, (p) => {
          let recentLikers = [...(p.recentLikers || [])];
          if (res.liked && me?.userId) {
            if (!recentLikers.some((l) => Number(l.userId) === me.userId)) {
              recentLikers = [
                {
                  userId: me.userId,
                  fullName: me.userName,
                  username: user?.username || me.userName,
                  avatarUrl: me.avatarUrl
                },
                ...recentLikers
              ];
            }
          } else if (me?.userId) {
            recentLikers = recentLikers.filter((l) => Number(l.userId) !== me.userId);
          }
          return {
            ...p,
            viewerHasLiked: res.liked,
            likesCount: res.likesCount,
            recentLikers
          };
        });
        postLikedByIdRef.current = { ...postLikedByIdRef.current, [post.id]: res.liked };
        await setLocalPostLikedByIdentity(post.id, localLikeViewerIdentity(user || {}), res.liked);
      } catch {
        revert();
        await setLocalPostLikedByIdentity(post.id, localLikeViewerIdentity(user || {}), prevSnapshot.liked);
        if (nextLiked && !isOwnPost) {
          await appendLocalEngagementNotification({
            type: "post_like",
            actorName: user?.fullName || "Someone",
            recipientDisplayName: post.userName,
            postId: post.id,
            isReel: !!post.videoUrl,
            ...localEngagementPostPreview(post)
          });
        }
      } finally {
        setLikeBusyByPostId((prev) => ({ ...prev, [post.id]: false }));
        likeToggleInFlightRef.current[post.id] = false;
      }
    },
    [readPostEngagement, token, updatePostById, user?.email, user?.fullName, user?.id, user?.username]
  );

  const likeReelFromDoubleTap = useCallback(
    (post: HomePost) => {
      triggerReelLikeBurst(post.id);
      const { liked } = readPostEngagement(post.id, post);
      if (!liked) void togglePostLike(post);
    },
    [readPostEngagement, togglePostLike, triggerReelLikeBurst]
  );

  const onPostMediaTap = useCallback(
    (post: HomePost) => {
      if (!postHasViewableMedia(post)) return;
      const now = Date.now();
      const lastTap = reelTapTsRef.current[post.id] || 0;
      if (now - lastTap <= REEL_DOUBLE_TAP_MS) {
        const pending = reelTapTimeoutRef.current[post.id];
        if (pending) clearTimeout(pending);
        reelTapTimeoutRef.current[post.id] = null;
        reelTapTsRef.current[post.id] = 0;
        if (!postLikedByIdRef.current[post.id]) {
          void togglePostLike(post);
        }
        return;
      }
      reelTapTsRef.current[post.id] = now;
      const pending = reelTapTimeoutRef.current[post.id];
      if (pending) clearTimeout(pending);
      reelTapTimeoutRef.current[post.id] = setTimeout(() => {
        reelTapTimeoutRef.current[post.id] = null;
        openPostFromFeed(post);
      }, REEL_SINGLE_TAP_DELAY_MS);
    },
    [openPostFromFeed, togglePostLike]
  );

  const onReelSurfaceTap = useCallback(
    (post: HomePost) => {
      if (!postHasViewableMedia(post)) return;
      const now = Date.now();
      const lastTap = reelTapTsRef.current[post.id] || 0;
      if (now - lastTap <= REEL_DOUBLE_TAP_MS) {
        const pending = reelTapTimeoutRef.current[post.id];
        if (pending) clearTimeout(pending);
        reelTapTimeoutRef.current[post.id] = null;
        reelTapTsRef.current[post.id] = 0;
        likeReelFromDoubleTap(post);
        return;
      }
      reelTapTsRef.current[post.id] = now;
      const pending = reelTapTimeoutRef.current[post.id];
      if (pending) clearTimeout(pending);
      reelTapTimeoutRef.current[post.id] = setTimeout(() => {
        reelTapTimeoutRef.current[post.id] = null;
        if (reelImmersiveMode) {
          if (!post.videoUrl) return;
          setReelUserPaused((prev) => !prev);
          return;
        }
        openPostFromFeed(post);
      }, REEL_SINGLE_TAP_DELAY_MS);
    },
    [likeReelFromDoubleTap, openPostFromFeed, reelImmersiveMode]
  );

  useEffect(() => {
    return () => {
      const pending = Object.values(reelTapTimeoutRef.current);
      pending.forEach((t) => {
        if (t) clearTimeout(t);
      });
      if (reelMuteFeedbackTimerRef.current) clearTimeout(reelMuteFeedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (reelImmersiveMode) {
      setIsReelMuted(false);
      setReelUserPaused(false);
    } else {
      setIsReelMuted(true);
      setReelUserPaused(false);
    }
    setReelMuteFeedback(null);
    if (reelMuteFeedbackTimerRef.current) {
      clearTimeout(reelMuteFeedbackTimerRef.current);
      reelMuteFeedbackTimerRef.current = null;
    }
  }, [reelImmersiveMode]);

  useEffect(() => {
    setHomeReelImmersiveActive(reelImmersiveMode);
    return () => setHomeReelImmersiveActive(false);
  }, [reelImmersiveMode]);

  useEffect(() => {
    return registerHomeReelImmersiveExit(exitReelImmersive);
  }, [exitReelImmersive]);

  useEffect(() => {
    setReelUserPaused(false);
  }, [playingPostId]);

  const togglePostSave = useCallback(
    async (post: HomePost) => {
      if (!token) {
        Alert.alert(t("loginRequired"), t("loginRequiredSave"));
        return;
      }
      const nextSaved = !post.viewerHasSaved;
      setSaveBusyByPostId((prev) => ({ ...prev, [post.id]: true }));
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, viewerHasSaved: nextSaved } : p)));
      try {
        const res = nextSaved ? await saveHomePost(token, post.id) : await unsaveHomePost(token, post.id);
        setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, viewerHasSaved: res.saved } : p)));
        setActiveReelOptionsPost((current) => (current?.id === post.id ? { ...current, viewerHasSaved: res.saved } : current));
      } catch {
        setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, viewerHasSaved: !nextSaved } : p)));
        Alert.alert(t("saveFailed"), t("savePostFailed"));
      } finally {
        setSaveBusyByPostId((prev) => ({ ...prev, [post.id]: false }));
      }
    },
    [token]
  );

  const applyRepostState = useCallback(
    (postId: number, reshared: boolean, quoteCaption?: string, resharesCount?: number, recentResharers?: HomePost["recentResharers"]) => {
      const patch = (p: HomePost): HomePost => {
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
      };
      setPosts((prev) => prev.map(patch));
      setRepostPost((cur) => (cur?.id === postId ? patch(cur) : cur));
      setActiveReelOptionsPost((cur) => (cur?.id === postId ? patch(cur) : cur));
      setReelModalViewer((current) => {
        if (!current) return current;
        return { ...current, posts: current.posts.map(patch) };
      });
      if (token) {
        void fetchRepostFeed(token)
          .then((data) => setRepostFeedItems(data.posts || []))
          .catch(() => {});
      }
    },
    [token, user]
  );

  const onNotInterestedInPost = useCallback((post: HomePost) => {
    setDismissedPostIds((prev) => (prev.includes(post.id) ? prev : [...prev, post.id]));
    setReelModalViewer((v) => {
      if (!v || !v.posts.some((p) => p.id === post.id)) return v;
      const nextPosts = v.posts.filter((p) => p.id !== post.id);
      if (nextPosts.length === 0) return null;
      const removedIndex = v.posts.findIndex((p) => p.id === post.id);
      let nextInitial = v.initialIndex;
      if (removedIndex !== -1 && removedIndex < nextInitial) {
        nextInitial = Math.max(0, nextInitial - 1);
      }
      if (removedIndex !== -1 && removedIndex === nextInitial && nextInitial >= nextPosts.length) {
        nextInitial = Math.max(0, nextPosts.length - 1);
      }
      if (nextInitial >= nextPosts.length) nextInitial = Math.max(0, nextPosts.length - 1);
      return { posts: nextPosts, initialIndex: nextInitial };
    });
    setPlayingPostId((cur) => (cur === post.id ? null : cur));
    setActiveReelOptionsPost(null);
    Alert.alert(t("gotItHidePost"), t("gotItHidePostMsg"));
  }, []);

  const onReportPost = useCallback(
    (post: HomePost) => {
      setActiveReelOptionsPost(null);
      if (!token) {
        Alert.alert(t("loginRequired"), t("loginRequiredReport"));
        return;
      }
      setReportTargetPost(post);
    },
    [token, t]
  );

  const onBlockUserFromPost = useCallback(
    (post: HomePost) => {
      if (!token) {
        if (Platform.OS === "web" && typeof window !== "undefined") {
          window.alert("Please log in to block accounts.");
        } else {
          Alert.alert(t("loginRequired"), "Please log in to block accounts.");
        }
        return;
      }
      if (viewerOwnsPost(post, user)) return;
      const targetUserId = Number(post.userId);
      if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
        if (Platform.OS === "web" && typeof window !== "undefined") {
          window.alert("Could not find this account to block.");
        } else {
          Alert.alert("Error", "Could not find this account to block.");
        }
        return;
      }
      const name = String(post.userName || "this account").trim() || "this account";
      void (async () => {
        const confirmed = await confirmAction(
          "Block",
          `Block ${name}? They won't be able to see your posts, and you won't see theirs.`,
          "Block"
        );
        if (!confirmed) return;
        setActiveReelOptionsPost(null);
        try {
          await blockUser(token, targetUserId);
          await rememberBlockedUser(
            { userId: targetUserId, fullName: name, username: null, avatarUrl: post.authorAvatarUrl ?? null },
            user?.id
          );
          void clearHomeFeedCache(user?.id);
          setPosts((prev) =>
            filterPostsByBlockedUsers(prev, [{ userId: targetUserId, fullName: name, username: null }])
          );
          setRepostFeedItems((prev) =>
            filterPostsByBlockedUsers(prev, [{ userId: targetUserId, fullName: name, username: null }])
          );
          if (Platform.OS === "web" && typeof window !== "undefined") {
            window.alert(`${name} has been blocked.`);
          } else {
            Alert.alert("Blocked", `${name} has been blocked.`);
          }
        } catch {
          if (Platform.OS === "web" && typeof window !== "undefined") {
            window.alert("Could not block this account. Try again.");
          } else {
            Alert.alert("Error", "Could not block this account. Try again.");
          }
        }
      })();
    },
    [token, user, t]
  );

  const onUnblockUserFromPost = useCallback(
    (post: HomePost) => {
      if (!token) {
        if (Platform.OS === "web" && typeof window !== "undefined") {
          window.alert("Please log in to unblock accounts.");
        } else {
          Alert.alert(t("loginRequired"), "Please log in to unblock accounts.");
        }
        return;
      }
      const targetUserId = Number(post.userId);
      if (!Number.isFinite(targetUserId) || targetUserId <= 0) return;
      const name = String(post.userName || "this account").trim() || "this account";
      void (async () => {
        setActiveReelOptionsPost(null);
        try {
          await unblockUser(token, targetUserId);
          await forgetBlockedUser(targetUserId, user?.id);
          await reloadBlockedUsers();
          if (Platform.OS === "web" && typeof window !== "undefined") {
            window.alert(`${name} has been unblocked.`);
          } else {
            Alert.alert("Unblocked", `${name} has been unblocked.`);
          }
        } catch {
          if (Platform.OS === "web" && typeof window !== "undefined") {
            window.alert("Could not unblock this account. Try again.");
          } else {
            Alert.alert("Error", "Could not unblock this account. Try again.");
          }
        }
      })();
    },
    [reloadBlockedUsers, token, user?.id, t]
  );

  const confirmDeleteOwnPost = useCallback(
    (post: HomePost) => {
      if (post.id < 0) {
        setPosts((prev) => prev.filter((p) => p.id !== post.id));
        setPlayingPostId((cur) => (cur === post.id ? null : cur));
        return;
      }
      if (!token) {
        if (Platform.OS === "web" && typeof window !== "undefined") {
          window.alert("Please log in to delete posts.");
        } else {
          Alert.alert(t("loginRequired"), t("loginRequiredDelete"));
        }
        return;
      }
      if (!viewerOwnsPost(post, user)) {
        if (Platform.OS === "web" && typeof window !== "undefined") {
          window.alert("You can only delete your own posts.");
        } else {
          Alert.alert(t("notAllowedTitle"), t("notAllowedDeleteOwn"));
        }
        return;
      }

      const runDelete = async () => {
        try {
          await deleteHomePost(token, post.id);
          setPosts((prev) => prev.filter((p) => p.id !== post.id));
          setRepostFeedItems((prev) => prev.filter((p) => p.id !== post.id));
          setActiveReelOptionsPost(null);
          setReelModalViewer((v) => {
            if (!v) return null;
            const nextPosts = v.posts.filter((p) => p.id !== post.id);
            if (nextPosts.length === 0) return null;
            const nextIndex = Math.min(v.initialIndex, nextPosts.length - 1);
            return { posts: nextPosts, initialIndex: nextIndex };
          });
          setPlayingPostId((cur) => (cur === post.id ? null : cur));
          emitPostDeleted(post.id);
          void removePostFromHomeFeedCache(post.id, user?.id);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : "Could not delete this post.";
          if (Platform.OS === "web" && typeof window !== "undefined") {
            window.alert(msg);
          } else {
            Alert.alert(t("deleteFailed"), msg);
          }
        }
      };

      // React Native Web: Alert.alert with buttons is unreliable; nothing runs → no DELETE request.
      if (Platform.OS === "web" && typeof window !== "undefined") {
        setActiveReelOptionsPost(null);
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
    [t, token, user]
  );

  const viewerOwnsComment = useCallback(
    (c: HomeCommentRow) => {
      if (c.userId != null && user?.id != null && Number(c.userId) === Number(user.id)) return true;
      const normViewer = normalizeIdentity(user?.fullName || "");
      const normAuthor = normalizeIdentity(c.user);
      return !!normViewer && !!normAuthor && normViewer === normAuthor;
    },
    [user?.fullName, user?.id]
  );

  const confirmDeleteComment = useCallback(
    (postId: number, comment: HomeCommentRow) => {
      const runDelete = async () => {
        const id = String(comment.id);
        const pruneIds = (list: HomeCommentRow[], rootId: string) => {
          const removed = new Set<string>([rootId]);
          const walk = (cid: string) => {
            for (const row of list) {
              if (String(row.parentCommentId) === cid) {
                const rid = String(row.id);
                if (!removed.has(rid)) {
                  removed.add(rid);
                  walk(rid);
                }
              }
            }
          };
          walk(rootId);
          return removed;
        };

        if (id.startsWith("lc-")) {
          await removeLocalCommentForPost(postId, id);
          setCommentsByPost((prev) => {
            const list = prev[postId] ?? [];
            const removed = pruneIds(list, id);
            return { ...prev, [postId]: list.filter((c) => !removed.has(String(c.id))) };
          });
          setPosts((prev) =>
            prev.map((p) =>
              p.id === postId ? { ...p, commentsCount: Math.max(0, Number(p.commentsCount ?? 1) - 1) } : p
            )
          );
          return;
        }

        if (!token) return;
        try {
          const res = await deleteHomePostComment(token, postId, id);
          setCommentsByPost((prev) => {
            const list = prev[postId] ?? [];
            const removed = pruneIds(list, id);
            return { ...prev, [postId]: list.filter((c) => !removed.has(String(c.id))) };
          });
          setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, commentsCount: res.commentsCount } : p)));
        } catch (e) {
          Alert.alert(t("deleteFailed"), e instanceof Error ? e.message : t("deleteFailed"));
        }
      };

      if (Platform.OS === "web") {
        setTimeout(() => {
          if (!window.confirm(`${t("deleteCommentTitle")}\n${t("deleteCommentBody")}`)) return;
          void runDelete();
        }, 0);
        return;
      }

      Alert.alert(t("deleteCommentTitle"), t("deleteCommentBody"), [
        { text: t("cancel"), style: "cancel" },
        { text: t("deleteConfirm"), style: "destructive", onPress: () => void runDelete() }
      ]);
    },
    [t, token]
  );

  const submitComment = useCallback(async () => {
    const text = commentDraft.trim();
    if (!text || !activeCommentsPost || commentSubmittingRef.current) return;
    commentSubmittingRef.current = true;
    setCommentSubmitting(true);
    try {
    const post = activeCommentsPost;
    const normalizedPostName = normalizeIdentity(post.userName);
    const normalizedCurrentUserName = normalizeIdentity(user?.fullName || "");
    const postUserId = Number(post.userId);
    const isOwnPost =
      (postUserId > 0 && postUserId === Number(user?.id)) ||
      (!postUserId && normalizedPostName && normalizedPostName === normalizedCurrentUserName);

    const replyTarget = replyingTo;
    const parentNum = replyTarget ? Number(replyTarget.id) : NaN;
    const parentIdStr = Number.isFinite(parentNum) && parentNum > 0 ? String(Math.trunc(parentNum)) : undefined;

    if (token) {
      try {
        const res = await createHomePostComment(token, post.id, text, {
          parentCommentId: parentIdStr != null ? Number(parentIdStr) : undefined
        });
        const createdRaw = res.comment.createdAt;
        const createdIso =
          typeof createdRaw === "string"
            ? createdRaw
            : createdRaw != null
              ? new Date(createdRaw as Date).toISOString()
              : new Date().toISOString();
        const row: HomeCommentRow = {
          id: String(res.comment.id),
          user: res.comment.user || user?.fullName || "You",
          text: res.comment.text || text,
          likes: res.comment.likes ?? 0,
          createdAt: createdIso,
          parentCommentId: res.comment.parentCommentId ?? parentIdStr,
          ...(res.comment.userId != null && Number(res.comment.userId) > 0 ? { userId: Number(res.comment.userId) } : user?.id ? { userId: user.id } : {}),
          ...(res.comment.avatarUrl && String(res.comment.avatarUrl).trim()
            ? { avatarUrl: String(res.comment.avatarUrl).trim() }
            : user?.avatarUrl && String(user.avatarUrl).trim()
              ? { avatarUrl: String(user.avatarUrl).trim() }
              : {})
        };
        setCommentsByPost((prev) => {
          const list = prev[post.id] ?? [];
          const withoutDup = list.filter((c) => String(c.id) !== row.id);
          return { ...prev, [post.id]: [row, ...withoutDup] };
        });
        setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, commentsCount: res.commentsCount } : p)));
        setCommentDraft("");
        setReplyingTo(null);
        return;
      } catch {
        if (token) {
          Alert.alert(t("shareFailed"), "Could not post comment. Check your connection and try again.");
          return;
        }
      }
    }

    const nowIso = new Date().toISOString();
    setCommentsByPost((prev) => {
      const list = prev[post.id] ?? [];
      return {
        ...prev,
        [post.id]: [
          {
            id: `c-${Date.now()}`,
            user: user?.fullName || "You",
            text,
            likes: 0,
            createdAt: nowIso,
            parentCommentId: parentIdStr,
            ...(user?.avatarUrl && String(user.avatarUrl).trim() ? { avatarUrl: String(user.avatarUrl).trim() } : {})
          },
          ...list
        ]
      };
    });
    await addLocalCommentForPost({
      postId: post.id,
      user: user?.fullName || "You",
      userKey: user?.email || String(user?.id || ""),
      text,
      likes: 0,
      parentCommentId: parentIdStr
    });
    setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, commentsCount: p.commentsCount + 1 } : p)));
    setCommentDraft("");
    setReplyingTo(null);
    const excerpt = text.length > 120 ? `${text.slice(0, 117)}...` : text;
    if (replyTarget) {
      const parentNameNorm = normalizeIdentity(replyTarget.user);
      if (parentNameNorm && parentNameNorm !== normalizedCurrentUserName) {
        await appendLocalEngagementNotification({
          type: "comment_reply",
          actorName: user?.fullName || "Someone",
          recipientDisplayName: replyTarget.user,
          postId: post.id,
          isReel: !!post.videoUrl,
          commentExcerpt: excerpt,
          ...localEngagementPostPreview(post)
        });
      }
    } else if (!isOwnPost) {
      await appendLocalEngagementNotification({
        type: "post_comment",
        actorName: user?.fullName || "Someone",
        recipientDisplayName: post.userName,
        postId: post.id,
        isReel: !!post.videoUrl,
        commentExcerpt: excerpt,
        ...localEngagementPostPreview(post)
      });
    }
  } finally {
    commentSubmittingRef.current = false;
    setCommentSubmitting(false);
  }
  }, [activeCommentsPost, commentDraft, replyingTo, t, token, user?.avatarUrl, user?.email, user?.fullName, user?.id]);

  const toggleCommentSheetLike = useCallback((postId: number, commentId: string) => {
    setCommentInteractions((prev) => {
      const k = commentInteractionKey(postId, commentId);
      const cur = prev[k] ?? { liked: false, disliked: false };
      const liked = !cur.liked;
      return { ...prev, [k]: { liked, disliked: liked ? false : cur.disliked } };
    });
  }, []);

  const toggleCommentSheetDislike = useCallback((postId: number, commentId: string) => {
    setCommentInteractions((prev) => {
      const k = commentInteractionKey(postId, commentId);
      const cur = prev[k] ?? { liked: false, disliked: false };
      const disliked = !cur.disliked;
      return { ...prev, [k]: { liked: disliked ? false : cur.liked, disliked } };
    });
  }, []);

  const onCommentReplyPress = useCallback((c: HomeCommentRow) => {
    setReplyingTo({ id: String(c.id), user: c.user });
    const clean = String(c.user || "").replace(/^@/, "").trim();
    if (!clean) return;
    const mention = `@${clean} `;
    setCommentDraft((d) => (d.trim() ? `${d} ${mention}` : mention));
  }, []);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    StatusBar.setTranslucent(true);
    StatusBar.setBackgroundColor("transparent");
  }, []);

  useEffect(() => {
    StatusBar.setBarStyle(isReelSurfaceTab || isLiveTab ? "light-content" : "dark-content");
  }, [isLiveTab, isReelSurfaceTab]);

  const listHeader = useMemo(
    () => (
      <DeactivatedChromeWrap>
      <View style={styles.homeTopChrome}>
        <AppTopBar />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={[
            (isReelSurfaceTab || isLiveTab) ? styles.storyRowWrapDark : styles.storyRowWrap,
            styles.storyRowScrollCompact,
            isCompactHomeChrome ? styles.storyRowScrollCompactShort : null
          ]}
          contentContainerStyle={styles.storyRow}
        >
          <Pressable
            style={styles.storyItem}
            onPress={() => {
              if (!ownPlayableStories.length) {
                onOpenCreate?.("story");
                return;
              }
              setReelImmersiveMode(false);
              setReelModalViewer(null);
              setStoryPlaybackQueue(
                ownPlayableStories.map((s) => {
                  const av = storyAuthorAvatarUri(s, user, avatarLookup, posts);
                  return av ? { ...s, avatarUrl: av } : s;
                })
              );
              setActiveStoryIndex(0);
              setStoryOpen(true);
            }}
          >
            <View
              style={[
                styles.storyRing,
                ownPlayableStories.length
                  ? ownPlayableStories.some((s) => storyIsUnviewed(s, viewedStoryIds))
                    ? styles.storyRingNew
                    : styles.storyRingViewed
                  : (isReelSurfaceTab || isLiveTab)
                    ? styles.storyRingEmptyDark
                    : styles.storyRingEmptyLight
              ]}
            >
                <View style={styles.storyInner}>
                <UserAvatar
                  uri={
                    (ownPlayableStories.length
                      ? storyAuthorAvatarUri(ownPlayableStories[0], user, avatarLookup, posts)
                      : undefined) || user?.avatarUrl
                  }
                  name={user?.fullName || "You"}
                  size={56}
                  borderRadius={28}
                  style={styles.storyAvatarFill}
                  textStyle={styles.storyAvatarInitial}
                  fallbackBackgroundColor={STORY_FALLBACK_BG}
                  initialsColor={STORY_FALLBACK_INITIAL}
                />
                <Pressable
                  style={styles.yourStoryPlusBadge}
                  onPress={(e) => {
                    e.stopPropagation?.();
                    onOpenCreate?.("story");
                  }}
                  hitSlop={8}
                >
                  <Ionicons name="add" size={12} color="#111" />
                </Pressable>
                </View>
              </View>
            <Text style={(isReelSurfaceTab || isLiveTab) ? styles.storyNameDark : styles.storyName} numberOfLines={1}>
              {t("yourStory")}
            </Text>
          </Pressable>

          {activeLivePosts.map((post) => (
            <LiveStoryRing
              key={`live-story-${post.id}`}
              post={post}
              onPress={() => openLiveStream(post)}
              nameStyle={(isReelSurfaceTab || isLiveTab) ? styles.storyNameDark : styles.storyName}
            />
          ))}

          {storyGroupsWithoutLive.map((group) => (
            <Pressable
              key={group.key}
              style={styles.storyItem}
              onPress={() => {
                const first = group.stories.find((s) => !!(s.videoUrl || s.imageUrl)) ?? group.stories[0];
                if (!first || (!first.videoUrl && !first.imageUrl)) {
                  return;
                }
                setReelImmersiveMode(false);
              setReelModalViewer(null);
                const storyIds = group.stories.map((s) => s.id);
                setViewedStoryIds((prev) => {
                  const next = new Set(prev);
                  let changed = false;
                  for (const id of storyIds) {
                    if (!next.has(id)) {
                      next.add(id);
                      changed = true;
                    }
                  }
                  return changed ? next : prev;
                });
                setStories((prev) =>
                  prev.map((s) => (storyIds.includes(s.id) ? { ...s, viewed: true } : s))
                );
                const enriched = group.stories.map((s) => {
                  const av = storyAuthorAvatarUri(s, user, avatarLookup, posts) || group.avatarUrl;
                  return typeof av === "string" && av.trim() ? { ...s, avatarUrl: av.trim() } : s;
                });
                setStoryPlaybackQueue(enriched);
                setActiveStoryIndex(0);
                setStoryOpen(true);
              }}
            >
              <View
                style={[
                  styles.storyRing,
                  group.stories.some((s) => storyIsUnviewed(s, viewedStoryIds)) ? styles.storyRingNew : styles.storyRingViewed
                ]}
              >
                <View style={styles.storyInner}>
                  <UserAvatar
                    uri={storyAuthorAvatarUri(group.stories[0], user, avatarLookup, posts) || group.avatarUrl}
                    name={group.userName}
                    size={56}
                    borderRadius={28}
                    style={styles.storyAvatarFill}
                    textStyle={styles.storyAvatarInitial}
                    fallbackBackgroundColor={STORY_FALLBACK_BG}
                    initialsColor={STORY_FALLBACK_INITIAL}
                  />
                </View>
              </View>
              <Text style={styles.storyNameDark} numberOfLines={1}>
                {displayPersonName(group.userName)}
              </Text>
            </Pressable>
          ))}

        </ScrollView>

        <HomeProviderBanners />

        <View style={[styles.homeTopTabsBarDark, isCompactHomeChrome ? styles.homeTopTabsBarCompact : null]}>
          <View style={[styles.homeTopTabsRowDark, isCompactHomeChrome ? styles.homeTopTabsRowCompact : null]}>
            {visibleHomeTopTabs.map((tab) => {
              const isActive = activeHomeTab === tab;
              const isSchemesTab = tab === "schemes";
              return (
                <Pressable
                  key={tab}
                  onPress={() => {
                    if (isSchemesTab) {
                      navigateToSchemes();
                      return;
                    }
                    setActiveHomeTab(tab);
                  }}
                  style={({ pressed }) => [
                    styles.homeTopTabPressable,
                    pressed ? styles.homeTopTabPressablePressed : null,
                    pressed ? { transform: [{ scale: 0.92 }] } : null
                  ]}
                >
                  <Animated.View
                    style={[
                      styles.homeTopTabPillDark,
                      isActive ? styles.homeTopTabPillActiveDark : null,
                      isSchemesTab && !isActive ? styles.homeTopTabPillSchemesDark : null
                    ]}
                  >
                    {isSchemesTab ? (
                      <Ionicons name="ribbon-outline" size={14} color={APP_LIME} />
                    ) : null}
                    <Text
                      style={[
                        styles.homeTopTabTextDark,
                        isActive ? styles.homeTopTabTextActivePillDark : null,
                        isSchemesTab && !isActive ? styles.homeTopTabTextSchemesDark : null
                      ]}
                    >
                      {homeTabLabel(tab)}
                    </Text>
                  </Animated.View>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.homeTopTabsSeparator} />
        </View>
      </View>
      </DeactivatedChromeWrap>
    ),
    [
      activeHomeTab,
      activeLivePosts,
      avatarLookup,
      displayPersonName,
      homeTabLabel,
      isCompactHomeChrome,
      isReelSurfaceTab,
      isLiveTab,
      onOpenCreate,
      openLiveStream,
      ownPlayableStories,
      posts,
      storyGroupsWithoutLive,
      user,
      viewedStoryIds,
      visibleHomeTopTabs,
    ]
  );

  const renderFullScreenReel = useCallback(
    ({ item: post, index: _index }: { item: HomePost; index: number }) => {
      const reelContentWidth = reelFrameWidth > 0 ? reelFrameWidth : windowWidth;
      const pageH = effectiveReelSlotHeight;
      const compactReelChrome = !reelImmersiveMode && pageH < 560;
      const railIconSize = compactReelChrome ? 18 : REEL_ACTION_ICON;
      const railLikeIconSize = compactReelChrome ? 19 : REEL_ACTION_ICON_LIKE;
      const isActiveVideo = Number(playingPostId) === Number(post.id) && !!post.videoUrl;
      const shouldPlayReel = isActiveVideo && canPlayReelFeed && !reelUserPaused;
      const nearActive =
        Number.isFinite(_index) &&
        (() => {
          const activeIdx = tabPosts.findIndex((p) => Number(p.id) === Number(playingPostId));
          if (activeIdx < 0) return isActiveVideo;
          return Math.abs(_index - activeIdx) <= 1;
        })();
      const mountVideo = !!post.videoUrl && (isActiveVideo || nearActive);
      const postUserId = Number(post.userId);
      const normalizedPostName = normalizeIdentity(post.userName);
      const normalizedCurrentUserName = normalizeIdentity(user?.fullName || "");
      const isOwnPost =
        (postUserId > 0 && postUserId === Number(user?.id)) ||
        (!postUserId && normalizedPostName && normalizedPostName === normalizedCurrentUserName);
      const relationship = postUserId > 0 ? relationships[postUserId] : null;
      const localRelationship = legacyRelationshipByName[normalizedPostName];
      const legacyStatus = legacyFollowStateByName[normalizedPostName] || "none";
      const currentFollowStatus = resolveFollowStatus(
        relationship?.viewerStatus,
        localRelationship?.viewerStatus,
        legacyStatus
      );
      const followLabel = labelForFollowStatus(
        relationship?.viewerStatus,
        localRelationship?.viewerStatus,
        legacyStatus,
        !!(postUserId > 0 && followBusyByUserId[postUserId])
      );
      const postComments = commentsByPost[post.id] ?? [];
      const shownCommentsCount = Math.max(Number(post.commentsCount ?? 0), postComments.length);
      const shownRepostsCount = shownResharesCount(post);
      const gallery = postImageGallery(post);
      const isCarousel = gallery.length > 1;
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
      const hasMusicTrack = postHasAttachedMusic(post);
      const showVolumeControl = postShowsVolumeControl(post);
      const separateMusicPlaying = hasMusicTrack && activeReelMusicPostId === post.id;
      // Immersive: same top safe inset for photos + reels so back overlays media (no extra letterbox gap).
      const statusSafeTop = reelImmersiveMode ? Math.max(modalTopInset, insets.top, 0) : 0;
      const mediaContentH = Math.max(1, pageH - statusSafeTop);
      const mediaFrameStyle =
        statusSafeTop > 0
          ? ({ position: "absolute" as const, left: 0, right: 0, top: statusSafeTop, bottom: 0 } as const)
          : StyleSheet.absoluteFillObject;
      // Keep play/pause taps off the author row so native video cannot steal username presses.
      const overlayTouchReserve = Math.max(176, insets.bottom + 156);
      const mediaTapStyle =
        statusSafeTop > 0
          ? ({ position: "absolute" as const, left: 0, right: 0, top: statusSafeTop, bottom: overlayTouchReserve } as const)
          : ({ ...StyleSheet.absoluteFillObject, bottom: overlayTouchReserve } as const);
      const immersiveVideoFit = reelImmersiveMode ? "cover" : "auto";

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
                      posterUri={reelPoster || undefined}
                      playbackKey={`feed-${post.id}-r${feedResumeToken}`}
                      shouldPlay={shouldPlayReel}
                      preloadOnly={!isActiveVideo}
                      resumePositionMillis={isActiveVideo ? Number(getReelProgress(post.id)?.position || 0) : 0}
                      containerWidth={reelContentWidth}
                      containerHeight={mediaContentH}
                      fit={immersiveVideoFit}
                      isLooping
                      isMuted={isReelMuted || separateMusicPlaying || !isActiveVideo}
                      useNativeControls={false}
                      telemetryPostId={post.id}
                      onStatusUpdate={(status) => onReelStatusUpdate(post.id, status)}
                    />
                  </View>
                ) : reelPoster ? (
                  <FeedImage
                    source={{ uri: reelPoster }}
                    style={styles.reelVideoFull}
                    contentFit="cover"
                    recyclingKey={reelPoster}
                  />
                ) : (
                  <View style={[styles.reelVideoFull, { backgroundColor: "#000" }]} />
                )}
                {reelUserPaused && isActiveVideo ? (
                  <View style={styles.reelPauseOverlay} pointerEvents="none">
                    <View style={styles.reelPauseGlassCircle}>
                      <Ionicons name="play" size={32} color={APP_LIME} style={styles.reelPausePlayIcon} />
                    </View>
                    {isReelMuted ? (
                      <View style={styles.reelPauseMutedPill}>
                        <Ionicons name="volume-mute" size={14} color="#fff" />
                        <Text style={styles.reelPauseMutedText}>Muted</Text>
                      </View>
                    ) : null}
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
                top: statusSafeTop
              }}
              contentContainerStyle={{ width: reelContentWidth * gallery.length }}
              onScroll={(e) => {
                const w = e.nativeEvent.layoutMeasurement.width || reelContentWidth;
                if (w <= 0) return;
                const page = carouselIndexFromOffset(e.nativeEvent.contentOffset.x, w, gallery.length - 1);
                setCarouselPageByPostId((prev) =>
                  prev[post.id] === page ? prev : { ...prev, [post.id]: page }
                );
              }}
              scrollEventThrottle={16}
              onMomentumScrollEnd={(e) => {
                const w = e.nativeEvent.layoutMeasurement.width || reelContentWidth;
                if (w <= 0) return;
                const page = carouselIndexFromOffset(e.nativeEvent.contentOffset.x, w, gallery.length - 1);
                setCarouselPageByPostId((prev) =>
                  prev[post.id] === page ? prev : { ...prev, [post.id]: page }
                );
              }}
            >
              {gallery.map((uri, i) => (
                <Pressable
                  key={`reel-carousel-${post.id}-${i}-${uri.slice(-24)}`}
                  style={{
                    width: reelContentWidth,
                    height: Math.max(1, mediaContentH - overlayTouchReserve),
                    backgroundColor: "#000",
                    alignItems: "center",
                    justifyContent: "center"
                  }}
                  onPress={() => onReelSurfaceTap(post)}
                >
                  {isVideoMediaUrl(uri) ? (
                    <ContainedAppVideo
                      uri={uri}
                      shouldPlay={isActiveVideo && (carouselPageByPostId[post.id] ?? 0) === i && !reelUserPaused}
                      isMuted={isReelMuted}
                      containerWidth={reelContentWidth}
                      containerHeight={Math.max(1, mediaContentH - overlayTouchReserve)}
                      fit="cover"
                      isLooping
                      useNativeControls={false}
                    />
                  ) : (
                    <FeedImage
                      source={{ uri }}
                      style={{ width: reelContentWidth, height: Math.max(1, mediaContentH - overlayTouchReserve) }}
                      contentFit="cover"
                      recyclingKey={uri}
                    />
                  )}
                </Pressable>
              ))}
            </ScrollView>
          ) : reelPoster ? (
            <>
              <View style={mediaFrameStyle} pointerEvents="none">
                <FeedImage
                  source={{ uri: reelPoster }}
                  style={styles.reelVideoFull}
                  contentFit="cover"
                  recyclingKey={reelPoster}
                />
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
            <View style={[styles.postCarouselDots, styles.reelCarouselDots]} pointerEvents="none">
              {gallery.map((_, i) => {
                const active = (carouselPageByPostId[post.id] ?? 0) === i;
                return (
                  <View
                    key={i}
                    style={[styles.postCarouselDot, active ? styles.postCarouselDotActive : styles.postCarouselDotInactive]}
                  />
                );
              })}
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
              <Text
                style={[
                  styles.reelCreativeText,
                  { color: creativeTextColor },
                  creativeMeta.textBackground ? styles.reelCreativeTextBg : null
                ]}
                numberOfLines={2}
              >
                {reelOverlayText}
              </Text>
            </View>
          ) : null}
          <LinearGradient
            colors={["transparent", "rgba(10,14,11,0.5)", "rgba(10,14,11,0.94)"]}
            locations={[0.2, 0.56, 1]}
            style={styles.reelGradient}
            pointerEvents="none"
          />
          <View
            style={[
              styles.reelTopOverlay,
              { top: statusSafeTop + 12, paddingLeft: reelImmersiveMode ? 56 : 14 }
            ]}
            pointerEvents="box-none"
          >
            <View style={styles.reelTopBadge} pointerEvents="none">
              <Ionicons
                name={post.videoUrl ? "videocam" : isCarousel ? "images" : "leaf"}
                size={12}
                color={APP_LIME}
              />
              <Text style={styles.reelTopBadgeText}>
                {post.videoUrl
                  ? "REEL"
                  : isCarousel
                    ? `${(carouselPageByPostId[post.id] ?? 0) + 1}/${gallery.length}`
                    : "FEED"}
              </Text>
            </View>
            <View style={styles.reelTopActions} pointerEvents="auto">
              {showVolumeControl ? (
                <Pressable
                  style={styles.reelTopGlassBtn}
                  onPress={() => setIsReelMuted((v) => !v)}
                  accessibilityRole="button"
                  accessibilityLabel={isReelMuted ? "Unmute reel" : "Mute reel"}
                >
                  <Ionicons
                    name={isReelMuted ? "volume-mute" : "volume-high"}
                    size={17}
                    color={isReelMuted ? "#fff" : APP_LIME}
                  />
                </Pressable>
              ) : null}
              <Pressable
                style={[styles.reelTopGlassBtn, post.viewerHasSaved ? styles.reelTopGlassBtnActive : null]}
                onPress={() => void togglePostSave(post)}
                disabled={!!saveBusyByPostId[post.id]}
                accessibilityRole="button"
                accessibilityLabel={post.viewerHasSaved ? "Unsave reel" : "Save reel"}
              >
                <Ionicons
                  name={post.viewerHasSaved ? "bookmark" : "bookmark-outline"}
                  size={17}
                  color={post.viewerHasSaved ? APP_LIME : "#fff"}
                />
              </Pressable>
            </View>
          </View>
          <ReelLikeBurst
            postId={post.id}
            trigger={reelLikeBurstByPostId[post.id] || 0}
            seenRef={reelLikeBurstSeenRef}
          />
          <View
            style={[
              styles.reelOverlayWrap,
              {
                paddingTop: compactReelChrome ? 0 : 20,
                paddingBottom: compactReelChrome ? Math.max(10, insets.bottom + 6) : Math.max(18, insets.bottom + 14)
              }
            ]}
            pointerEvents="box-none"
          >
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
                  style={styles.reelUserNamePress}
                  onPress={() => openPostAuthorProfile(post)}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel={`${reelDisplayName} profile`}
                >
                  <Text style={styles.reelUserName} numberOfLines={1} ellipsizeMode="tail">
                    {reelDisplayName}
                  </Text>
                </Pressable>
                {!isOwnPost ? (
                  <Pressable
                    onPress={() => toggleFollow(postUserId > 0 ? postUserId : null, post.userName, currentFollowStatus)}
                    style={[
                      styles.reelFollowBtn,
                      currentFollowStatus === "accepted"
                        ? styles.reelFollowFollowing
                        : currentFollowStatus === "pending"
                          ? styles.reelFollowRequested
                          : styles.reelFollowDefault
                    ]}
                    disabled={(postUserId > 0 && !!followBusyByUserId[postUserId]) || currentFollowStatus === "pending"}
                  >
                    <Text
                      style={[
                        styles.reelFollowBtnText,
                        currentFollowStatus === "accepted"
                          ? styles.reelFollowBtnTextLime
                          : currentFollowStatus === "pending"
                            ? styles.reelFollowBtnTextMuted
                            : styles.reelFollowBtnTextOnDark
                      ]}
                    >
                      {followLabel}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {showMusicRow ? (
                <View style={styles.reelMusicRow}>
                  <Ionicons name="musical-notes" size={13} color={APP_LIME} />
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
            <View style={[styles.reelActionsCol, compactReelChrome ? styles.reelActionsColCompact : null]} pointerEvents="auto">
              <View style={[styles.reelActionItem, compactReelChrome ? styles.reelActionItemCompact : null]}>
                <Pressable
                  style={[
                    styles.reelActionGlassBtn,
                    compactReelChrome ? styles.reelActionGlassBtnCompact : null,
                    post.viewerHasLiked ? styles.reelActionGlassBtnActive : null
                  ]}
                  onPress={() => {
                    const liked = !!(postLikedByIdRef.current[post.id] ?? post.viewerHasLiked);
                    if (!liked) triggerReelLikeBurst(post.id);
                    void togglePostLike(post);
                  }}
                  disabled={!!likeBusyByPostId[post.id]}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={post.viewerHasLiked ? "Unlike" : "Like"}
                >
                  <Ionicons
                    name={post.viewerHasLiked ? "heart" : "heart-outline"}
                    size={railLikeIconSize}
                    color={post.viewerHasLiked ? likeActiveColor : REEL_LIKE_COLOR}
                  />
                </Pressable>
                <Pressable
                  onPress={() => void openPostLikesSheet(post)}
                  disabled={!post.likesCount}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="View likes"
                >
                  <Text style={[styles.reelActionCount, post.viewerHasLiked ? styles.reelActionCountLiked : null]}>
                    {post.likesCount}
                  </Text>
                </Pressable>
              </View>
              <Pressable
                style={[styles.reelActionItem, compactReelChrome ? styles.reelActionItemCompact : null]}
                onPress={() => openCommentsForPost(post)}
              >
                <View style={[styles.reelActionGlassBtn, compactReelChrome ? styles.reelActionGlassBtnCompact : null]}>
                  <Ionicons name="chatbubble-outline" size={railIconSize} color="#fff" />
                </View>
                <Text style={styles.reelActionCount}>{shownCommentsCount}</Text>
              </Pressable>
              <Pressable
                style={[styles.reelActionItem, compactReelChrome ? styles.reelActionItemCompact : null]}
                onPress={() => setSharePost(post)}
              >
                <View style={[styles.reelActionGlassBtn, compactReelChrome ? styles.reelActionGlassBtnCompact : null]}>
                  <Ionicons name="paper-plane-outline" size={railIconSize} color="#fff" />
                </View>
              </Pressable>
              {!isOwnPost ? (
                <Pressable
                  style={[styles.reelActionItem, compactReelChrome ? styles.reelActionItemCompact : null]}
                  onPress={() => setRepostPost(post)}
                  accessibilityRole="button"
                  accessibilityLabel={post.viewerHasReshared ? t("removeRepost") : t("repost")}
                >
                  <View
                    style={[
                      styles.reelActionGlassBtn,
                      compactReelChrome ? styles.reelActionGlassBtnCompact : null,
                      post.viewerHasReshared ? styles.reelActionGlassBtnActive : null
                    ]}
                  >
                    <Ionicons
                      name={post.viewerHasReshared ? "repeat" : "repeat-outline"}
                      size={railIconSize + 1}
                      color={post.viewerHasReshared ? APP_LIME : "#fff"}
                    />
                  </View>
                  <Text style={[styles.reelActionCount, post.viewerHasReshared ? styles.reelActionCountLiked : null]}>
                    {shownRepostsCount}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                style={[styles.reelActionItem, compactReelChrome ? styles.reelActionItemCompact : null]}
                onPress={() => setActiveReelOptionsPost(post)}
              >
                <View style={[styles.reelActionGlassBtn, compactReelChrome ? styles.reelActionGlassBtnCompact : null]}>
                  <Ionicons name="ellipsis-horizontal" size={railIconSize} color="#fff" />
                </View>
              </Pressable>
              {thumbUri ? (
                <Image source={{ uri: thumbUri }} style={[styles.reelDiscThumb, compactReelChrome ? styles.reelDiscThumbCompact : null]} />
              ) : (
                <View style={[styles.reelDiscThumb, compactReelChrome ? styles.reelDiscThumbCompact : null, styles.reelDiscThumbPlaceholder]}>
                  <Ionicons name="disc-outline" size={compactReelChrome ? 15 : 18} color={APP_LIME} />
                </View>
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
      canPlayMedia,
      canPlayReelFeed,
      carouselPageByPostId,
      commentsByPost,
      followBusyByUserId,
      insets.bottom,
      insets.top,
      isReelMuted,
      legacyFollowStateByName,
      legacyRelationshipByName,
      likeBusyByPostId,
      modalTopInset,
      openCommentsForPost,
      openPostLikesSheet,
      onAddReelToStory,
      playingPostId,
      activeReelMusicPostId,
      reelFrameWidth,
      effectiveReelSlotHeight,
      reelLikeBurstByPostId,
      reelImmersiveMode,
      reelUserPaused,
      relationships,
      saveBusyByPostId,
      tabPosts,
      toggleFollow,
      togglePostLike,
      triggerReelLikeBurst,
      onReelStatusUpdate,
      togglePostSave,
      setRepostPost,
      user?.fullName,
      user?.id,
      user?.avatarUrl,
      windowHeight,
      windowWidth,
      feedResumeToken,
      onReelSurfaceTap,
      displayFeedCopy,
      displayPersonName,
      displayPostCaption,
      language,
      t,
      labelForFollowStatus,
      resolveFollowStatus,
      openPostAuthorProfile,
      openReposterProfile
    ]
  );

  const renderPost = useCallback(
    ({ item: post, index }: { item: HomePost; index: number }) => {
      const feedDisplayName = displayPersonName(post.userName);
      const feedCaption = displayPostCaption(post.caption);
      const feedMusicLabel = postMusicDisplayLabel(post, language, t);
      const showFeedMusic = postShowsMusicRow(post) && !!feedMusicLabel;
      const isActive = playingPostId === post.id && !!post.videoUrl;
      const shouldPlayReel = isActive && canPlayReelFeed && !reelUserPaused;
      const gallery = postImageGallery(post);
      const isCarousel = !post.videoUrl && gallery.length > 1;
      const postComments = commentsByPost[post.id] ?? [];
      const shownCommentsCount = Math.max(Number(post.commentsCount ?? 0), postComments.length);
      const postUserId = Number(post.userId);
      const normalizedPostName = normalizeIdentity(post.userName);
      const normalizedCurrentUserName = normalizeIdentity(user?.fullName || "");
      const isOwnPost = (postUserId > 0 && postUserId === Number(user?.id)) || (!postUserId && normalizedPostName && normalizedPostName === normalizedCurrentUserName);
      const relationship = postUserId > 0 ? relationships[postUserId] : null;
      const localRelationship = legacyRelationshipByName[normalizedPostName];
      const legacyStatus = legacyFollowStateByName[normalizedPostName] || "none";
      const currentFollowStatus = resolveFollowStatus(
        relationship?.viewerStatus,
        localRelationship?.viewerStatus,
        legacyStatus
      );
      const followLabel = labelForFollowStatus(
        relationship?.viewerStatus,
        localRelationship?.viewerStatus,
        legacyStatus,
        !!(postUserId > 0 && followBusyByUserId[postUserId])
      );
      return (
        <>
        <View style={styles.postCard}>
          {(() => {
            const resharers = latestResharersForDisplay(post).map((r) => ({
              ...r,
              fullName: displayPersonName(r.fullName)
            }));
            if (!resharers.length) return null;
            return (
              <RepostAttribution
                variant="feed"
                people={resharers}
                actionLabel={t("repostedAction")}
                onPress={() => openReposterProfile(post, resharers[0])}
                onPressPerson={(person) => openReposterProfile(post, person)}
              />
            );
          })()}
          {post.repost?.quoteCaption ? (
            <Text style={styles.repostQuote}>{displayFeedCopy(post.repost.quoteCaption)}</Text>
          ) : null}
          <View style={styles.postTop}>
            <View style={styles.postUserRow}>
              <StoryRingAvatar
                uri={postAuthorAvatarUri(post, user)}
                name={post.userName}
                userId={post.userId}
                userName={post.userName}
                size={34}
                style={styles.userAvatar}
                fallbackBackgroundColor={APP_LIME}
                initialsColor="#fff"
                onPressFallback={() => openPostAuthorProfile(post)}
              />
              <Pressable
                style={styles.postUserNamePress}
                onPress={() => openPostAuthorProfile(post)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`${feedDisplayName} profile`}
              >
                <Text style={styles.userName} numberOfLines={1}>
                  {feedDisplayName} <Text style={styles.timeText}>• 13h</Text>
                </Text>
              </Pressable>
            </View>
            <View style={styles.postTopActions}>
              {!isOwnPost ? (
                <Pressable
                  onPress={() => toggleFollow(postUserId > 0 ? postUserId : null, post.userName, currentFollowStatus)}
                  style={styles.followChip}
                  disabled={(postUserId > 0 && !!followBusyByUserId[postUserId]) || currentFollowStatus === "pending"}
                >
                  <Text style={styles.followChipText}>{followLabel}</Text>
                </Pressable>
              ) : null}
            <Pressable hitSlop={10} onPress={() => setActiveReelOptionsPost(post)} accessibilityLabel="Post options">
              <Ionicons name="ellipsis-horizontal" size={18} color="#a8b3af" />
            </Pressable>
            </View>
          </View>

          <View style={[styles.postMedia, { backgroundColor: postTints[index % postTints.length] }]}>
            {post.videoUrl ? (
              <Pressable style={styles.videoTapArea} onPress={() => onPostMediaTap(post)}>
                {shouldPlayReel ? (
                  <FeedPostVideo
                    uri={post.videoUrl}
                    hlsUrl={post.hlsUrl}
                    playbackUrl={post.playbackUrl}
                    style={styles.video}
                    posterUri={post.thumbnailUrl || post.imageUrl || post.imageUrls?.[0] || undefined}
                  />
                ) : (
                  <>
                    <FeedMediaImage
                      style={styles.video}
                      uri={post.thumbnailUrl || post.imageUrl || post.imageUrls?.[0] || ""}
                      contentFit="cover"
                    />
                    <View style={styles.videoPreviewPlayBadge} pointerEvents="none">
                      <Ionicons name="play" size={20} color="#fff" />
                    </View>
                  </>
                )}
              </Pressable>
            ) : isCarousel ? (
              <View style={styles.videoTapArea}>
                <ScrollView
                  horizontal
                  pagingEnabled
                  nestedScrollEnabled
                  showsHorizontalScrollIndicator={false}
                  style={{ width: feedMediaWidth, height: feedMediaWidth }}
                  contentContainerStyle={{ width: feedMediaWidth * gallery.length }}
                  onScroll={(e) => {
                    const w = e.nativeEvent.layoutMeasurement.width || feedMediaWidth;
                    if (w <= 0) return;
                    const page = carouselIndexFromOffset(e.nativeEvent.contentOffset.x, w, gallery.length - 1);
                    setCarouselPageByPostId((prev) =>
                      prev[post.id] === page ? prev : { ...prev, [post.id]: page }
                    );
                  }}
                  scrollEventThrottle={16}
                  onMomentumScrollEnd={(e) => {
                    const w = e.nativeEvent.layoutMeasurement.width || feedMediaWidth;
                    if (w <= 0) return;
                    const page = carouselIndexFromOffset(e.nativeEvent.contentOffset.x, w, gallery.length - 1);
                    setCarouselPageByPostId((prev) =>
                      prev[post.id] === page ? prev : { ...prev, [post.id]: page }
                    );
                  }}
                >
                  {gallery.map((uri, i) => (
                    <Pressable
                      key={`${post.id}-${i}-${uri}`}
                      style={{
                        width: feedMediaWidth,
                        height: feedMediaWidth,
                        backgroundColor: "#111",
                        alignItems: "center",
                        justifyContent: "center"
                      }}
                      onPress={() => onPostMediaTap(post)}
                    >
                      {isVideoMediaUrl(uri) ? (
                        <ContainedAppVideo
                          uri={uri}
                          shouldPlay={(carouselPageByPostId[post.id] ?? 0) === i}
                          isMuted
                          containerWidth={feedMediaWidth}
                          containerHeight={feedMediaWidth}
                          fit="contain"
                          isLooping
                          useNativeControls={false}
                        />
                      ) : (
                        <FeedMediaImage
                          style={{ width: feedMediaWidth, height: feedMediaWidth }}
                          uri={uri}
                          contentFit="contain"
                        />
                      )}
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : gallery[0] ? (
              <Pressable style={styles.videoTapArea} onPress={() => onPostMediaTap(post)}>
                <FeedMediaImage style={styles.video} uri={gallery[0]} contentFit="cover" />
              </Pressable>
            ) : (
              <Pressable style={styles.videoTapArea} onPress={() => onPostMediaTap(post)}>
                <Ionicons name="play-circle-outline" size={48} color="#fff" />
              </Pressable>
            )}
            {isCarousel ? (
              <View style={styles.postCarouselDots} pointerEvents="none">
                {gallery.map((_, i) => {
                  const active = (carouselPageByPostId[post.id] ?? 0) === i;
                  return (
                    <View
                      key={i}
                      style={[styles.postCarouselDot, active ? styles.postCarouselDotActive : styles.postCarouselDotInactive]}
                    />
                  );
                })}
              </View>
            ) : null}
          </View>

          <View style={styles.postActionsRow}>
            <View style={styles.postActionsLeft}>
              <Pressable
                style={styles.postActionIconBtn}
                onPress={() => togglePostLike(post)}
                disabled={!!likeBusyByPostId[post.id]}
              >
                <Ionicons
                  name={post.viewerHasLiked ? "heart" : "heart-outline"}
                  size={25}
                  color={post.viewerHasLiked ? likeActiveColor : "#f8fafc"}
                />
              </Pressable>
              <Pressable style={styles.postActionIconBtn} onPress={() => openCommentsForPost(post)}>
                <Ionicons name="chatbubble-outline" size={23} color="#f8fafc" />
              </Pressable>
              <Pressable style={styles.postActionIconBtn} onPress={() => setSharePost(post)}>
                <Ionicons name="paper-plane-outline" size={22} color="#f8fafc" />
              </Pressable>
              {!isOwnPost ? (
                <Pressable
                  style={styles.postActionIconBtn}
                  onPress={() => setRepostPost(post)}
                  accessibilityRole="button"
                  accessibilityLabel={post.viewerHasReshared ? t("removeRepost") : t("repost")}
                >
                  <Ionicons
                    name={post.viewerHasReshared ? "repeat" : "repeat-outline"}
                    size={25}
                    color={post.viewerHasReshared ? likeActiveColor : "#f8fafc"}
                  />
                </Pressable>
              ) : null}
            </View>
            <Pressable style={styles.postActionIconBtn} onPress={() => void togglePostSave(post)}>
              <Ionicons
                name={post.viewerHasSaved ? "bookmark" : "bookmark-outline"}
                size={22}
                color={post.viewerHasSaved ? likeActiveColor : "#f8fafc"}
              />
            </Pressable>
          </View>

          <Pressable onPress={() => void openPostLikesSheet(post)} disabled={!post.likesCount}>
            <Text style={styles.likes}>{t("likesCountLabel", { count: post.likesCount })}</Text>
          </Pressable>
          {showFeedMusic ? (
            <View style={styles.postMusicRow}>
              <Ionicons name="musical-notes" size={13} color="#5f6f6a" />
              <Text style={styles.postMusicText} numberOfLines={1}>
                {feedMusicLabel}
              </Text>
            </View>
          ) : null}
          <Text style={styles.caption}>
            <Text style={styles.captionUser} onPress={() => openPostAuthorProfile(post)}>
              {feedDisplayName}
            </Text>
            {feedCaption ? ` ${feedCaption}` : ""}
          </Text>
          <Pressable onPress={() => openCommentsForPost(post)}>
            <Text style={styles.comments}>{t("viewAllComments", { count: shownCommentsCount })}</Text>
          </Pressable>
        </View>
        </>
      );
    },
    [
      activeHomeTab,
      carouselPageByPostId,
      commentsByPost,
      canPlayMedia,
      feedMediaWidth,
      followBusyByUserId,
      legacyFollowStateByName,
      legacyRelationshipByName,
      likeActiveColor,
      likeBusyByPostId,
      openCommentsForPost,
      onPostMediaTap,
      openPostLikesSheet,
      playingPostId,
      relationships,
      toggleFollow,
      togglePostLike,
      togglePostSave,
      setSharePost,
      setRepostPost,
      displayFeedCopy,
      displayPersonName,
      displayPostCaption,
      language,
      t,
      labelForFollowStatus,
      resolveFollowStatus,
      openPostAuthorProfile,
      openReposterProfile,
      user?.avatarUrl,
      user?.fullName,
      user?.id
    ]
  );

  const emptyTabTitle =
    activeHomeTab === "Friends"
      ? t("emptyFriendsTitle")
      : activeHomeTab === "live"
        ? t("emptyLiveTitle")
        : activeHomeTab === "Feed"
          ? t("emptyFeedTitle")
          : t("emptyNothingTitle");
  const emptyTabSubtitle =
    activeHomeTab === "Friends"
      ? t("emptyFriendsSub")
      : activeHomeTab === "live"
        ? t("emptyLiveSub")
        : t("emptyDefaultSub");

  const useFullScreenReelLayout = activeHomeTab === "Feed" || activeHomeTab === "Friends";

  // Align the pinned reel whenever immersive height changes (enter needs fullscreen offset; exit needs feed offset).
  const prevImmersiveForAlignRef = useRef(reelImmersiveMode);
  const pendingImmersiveRestoreRef = useRef(false);
  useEffect(() => {
    const immersiveToggled = prevImmersiveForAlignRef.current !== reelImmersiveMode;
    prevImmersiveForAlignRef.current = reelImmersiveMode;
    if (immersiveToggled) pendingImmersiveRestoreRef.current = true;
    if (!pendingImmersiveRestoreRef.current) return;

    const slotH = effectiveReelSlotHeight;
    if (slotH <= 0) return;
    // Entering: wait until slot is near-fullscreen so we don't lock in the short feed height.
    if (reelImmersiveMode && slotH < Math.round(windowHeight * 0.85)) return;

    let cancelled = false;
    const restorePinnedReel = () => {
      if (cancelled) return;
      const pinnedId = restoreFeedPostIdRef.current;
      let index = lastPlayingIndexRef.current;
      if (pinnedId != null) {
        const ix = tabPostsRef.current.findIndex((p) => Number(p.id) === Number(pinnedId));
        if (ix >= 0) index = ix;
      }
      index = Math.max(0, Math.min(Math.max(tabPostsRef.current.length - 1, 0), index));
      lastPlayingIndexRef.current = index;
      const post = tabPostsRef.current[index];
      if (post) {
        setPlayingPostId((cur) => (cur === post.id ? cur : post.id));
      }
      reelFeedListRef.current?.scrollToOffset({
        offset: index * slotH,
        animated: false
      });
    };

    const t0 = requestAnimationFrame(restorePinnedReel);
    const done = setTimeout(() => {
      if (cancelled) return;
      restorePinnedReel();
      pendingImmersiveRestoreRef.current = false;
      feedIgnoreViewabilityUntilRef.current = Date.now() + 80;
    }, 180);
    return () => {
      cancelled = true;
      cancelAnimationFrame(t0);
      clearTimeout(done);
    };
  }, [reelImmersiveMode, effectiveReelSlotHeight, windowHeight]);

  const feedListFooter = useMemo(() => {
    if (!feedLoadingMore) return null;
    return (
      <View style={styles.feedLoadMoreFooter}>
        <ActivityIndicator color={APP_LIME} />
      </View>
    );
  }, [feedLoadingMore]);

  useEffect(() => {
    // Stills only for the first couple items — video warm happens via viewability.
    for (const post of tabPosts.slice(0, 2)) prefetchPostMedia(post, { warmVideo: false });
  }, [tabPosts]);

  const isAccountDeactivated = useIsAccountDeactivated();

  useEffect(() => {
    if (!isAccountDeactivated) return;
    setStoryOpen(false);
    setReelImmersiveMode(false);
    setReelModalViewer(null);
    setWatchingLivePost(null);
    setSharePost(null);
  }, [isAccountDeactivated]);

  return (
    <View style={[styles.screen, (isReelSurfaceTab || isLiveTab) ? styles.screenDark : null]}>
      <Animated.View style={{ flex: 1, opacity: tabFadeAnim, transform: [{ translateY: tabSlideAnim }, { scale: tabScaleAnim }] }}>
      {isLiveTab ? (
        <View style={styles.reelsColumn}>
          {listHeader}
          {isAccountDeactivated ? (
            <DeactivatedContentPlaceholder featureLabel="live and posts" />
          ) : (
          <LiveHomeSection
            posts={posts}
            viewerUserId={viewerUserId}
            followingUserIds={followingUserIds}
            joinPostId={liveJoinPostId}
            onJoinConsumed={() => setLiveJoinPostId(null)}
            onOpenCreate={() => onOpenCreate?.("live")}
            onStartScheduledLive={(schedule: ScheduledLive) =>
              onOpenCreate?.("live", {
                liveTopic: schedule.topic,
                scheduledLiveId: schedule.id,
                autoStartLive: true
              })
            }
            scheduledRefreshKey={refreshToken}
            canDeletePost={(post) => viewerOwnsPost(post, user)}
            onDeletePost={confirmDeleteOwnPost}
            watchingPost={watchingLivePost}
            onWatchingChange={setWatchingLivePost}
          />
          )}
        </View>
      ) : useFullScreenReelLayout ? (
        <View style={[styles.reelsColumn, reelImmersiveMode ? styles.reelsColumnImmersive : null]}>
          {!reelImmersiveMode ? listHeader : null}
          <View style={[styles.reelSlot, reelImmersiveMode ? styles.reelImmersiveSlot : null]}>
            {reelImmersiveMode ? (
              <View
                style={[styles.reelViewerTopChrome, { paddingTop: modalTopInset + 14, zIndex: 6 }]}
                pointerEvents="box-none"
              >
                <Pressable
                  onPress={exitReelImmersive}
                  hitSlop={14}
                  style={styles.reelViewerBackBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Go back"
                >
                  <Ionicons name="arrow-back-outline" size={28} color="#fff" />
                </Pressable>
              </View>
            ) : null}
            {isAccountDeactivated ? (
              <DeactivatedContentPlaceholder featureLabel="reels and posts" />
            ) : (
            <View
              style={[styles.reelFrame, !reelImmersiveMode ? styles.reelFrameCard : null]}
              onLayout={(e) => {
                const { width, height } = e.nativeEvent.layout;
                if (!(width > 0 && height > 0)) return;
                // Ignore sub-pixel / keyboard chrome jitter — height thrash remounts paging + video.
                setReelFrameWidth((prev) => (Math.abs(prev - width) < 1 ? prev : width));
                setReelSlotHeight((prev) => {
                  if (Math.abs(prev - height) < 1) return prev;
                  // Immersive: ignore short measurements while tab bar/header are still hiding.
                  if (
                    reelImmersiveMode &&
                    prev >= Math.round(windowHeight * 0.85) &&
                    height < Math.round(windowHeight * 0.85)
                  ) {
                    return prev;
                  }
                  return height;
                });
              }}
            >
            {effectiveReelSlotHeight > 0 ? (
                <FlatList
                  ref={reelFeedListRef}
                  style={styles.reelFrameList}
                  nestedScrollEnabled
                  data={tabPosts}
                  keyExtractor={(item) => feedEntryIdentity(item)}
                  renderItem={renderFullScreenReel}
                  removeClippedSubviews={false}
                  initialNumToRender={2}
                  maxToRenderPerBatch={2}
                  windowSize={3}
                  updateCellsBatchingPeriod={16}
                  pagingEnabled
                  showsVerticalScrollIndicator={false}
                  snapToInterval={effectiveReelSlotHeight}
                  snapToAlignment="start"
                  decelerationRate="fast"
                  disableIntervalMomentum
                  scrollEventThrottle={16}
                  refreshControl={<RefreshControl refreshing={isPullRefreshing} onRefresh={onPullRefresh} tintColor={APP_LIME} />}
                  getItemLayout={(_data, index) => ({
                    length: effectiveReelSlotHeight,
                    offset: effectiveReelSlotHeight * index,
                    index
                  })}
                  onViewableItemsChanged={onViewableItemsChangedRef.current}
                  viewabilityConfig={reelViewabilityConfig}
                  onScroll={(e) => onReelMomentumEnd(e.nativeEvent.contentOffset.y)}
                  onMomentumScrollEnd={(e) => onReelMomentumEnd(e.nativeEvent.contentOffset.y)}
                  extraData={`${playingPostId}-${reelFrameWidth}-${reelUserPaused}-${canPlayReelFeed}-${isReelMuted}-${feedResumeToken}`}
                  onEndReached={onFeedEndReached}
                  onEndReachedThreshold={0.65}
                  ListFooterComponent={feedListFooter}
                  ListEmptyComponent={
                    <View style={[styles.emptyTabWrap, styles.emptyTabWrapDark]}>
                      <Text style={styles.emptyTabTitleDark}>{emptyTabTitle}</Text>
                      <Text style={styles.emptyTabSubDark}>{emptyTabSubtitle}</Text>
                    </View>
                  }
                />
            ) : null}
            </View>
            )}
          </View>
        </View>
      ) : (
      isAccountDeactivated ? (
        <View style={{ flex: 1 }}>
          {listHeader}
          <DeactivatedContentPlaceholder featureLabel="reels and posts" />
        </View>
      ) : (
      <FlatList
        data={tabPosts}
        keyExtractor={(item) => feedEntryIdentity(item)}
        renderItem={renderPost}
        removeClippedSubviews={Platform.OS === "android"}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        updateCellsBatchingPeriod={50}
        windowSize={7}
        refreshControl={<RefreshControl refreshing={isPullRefreshing} onRefresh={onPullRefresh} tintColor={APP_LIME} />}
        onEndReached={onFeedEndReached}
        onEndReachedThreshold={0.4}
        ListFooterComponent={feedListFooter}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
            <View style={[styles.emptyTabWrap, isReelSurfaceTab ? styles.emptyTabWrapDark : null]}>
              <Text style={isReelSurfaceTab ? styles.emptyTabTitleDark : styles.emptyTabTitle}>{emptyTabTitle}</Text>
              <Text style={isReelSurfaceTab ? styles.emptyTabSubDark : styles.emptyTabSub}>{emptyTabSubtitle}</Text>
          </View>
        }
          contentContainerStyle={[styles.feedBottom, isReelSurfaceTab ? styles.feedBottomDark : null]}
        onViewableItemsChanged={onViewableItemsChangedRef.current}
        viewabilityConfig={viewabilityConfig}
      />
      )
      )
      }
      </Animated.View>

      <Modal
        visible={isStoryOpen}
        animationType="fade"
        presentationStyle="fullScreen"
        statusBarTranslucent
        onRequestClose={closeStory}
      >
        <KeyboardAvoidingView
          style={styles.storyViewerRoot}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={[styles.storyViewerTopChrome, { paddingTop: modalTopInset }]}>
            <View style={styles.storyProgressRow}>
              {storyPlaybackQueue.map((s, idx) => {
                const isPast = idx < activeStoryIndex;
                const isActive = idx === activeStoryIndex;
                const width = isActive
                  ? progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] })
                  : "100%";
                return (
                  <View key={s.id} style={styles.storyProgressTrack}>
                    <Animated.View
                      style={[
                        styles.storyProgressFill,
                        {
                          width,
                          opacity: isPast || isActive ? 1 : 0.35
                        }
                      ]}
                    />
                  </View>
                );
              })}
            </View>

            <View style={styles.storyViewerTopRow}>
              <View style={styles.storyViewerUser}>
                <UserAvatar
                  uri={activeStoryAvatarUri}
                  name={activeStory?.userName || "U"}
                  size={34}
                  style={styles.storyViewerAvatar}
                  fallbackBackgroundColor={APP_LIME}
                  initialsColor="#fff"
                />
                <View style={styles.storyViewerMeta}>
                  <Text style={styles.storyViewerName} numberOfLines={1}>
                    {activeStory?.userName ? displayPersonName(activeStory.userName) : ""}
                  </Text>
                  {activeStoryTimeLabel ? (
                    <Text style={styles.storyViewerTime}>{activeStoryTimeLabel}</Text>
                  ) : null}
                </View>
              </View>
              <View style={styles.storyViewerTopActions}>
                {isOwnActiveStory ? (
                  <Pressable
                    onPress={confirmDeleteActiveStory}
                    hitSlop={10}
                    disabled={storyDeleteBusy}
                    accessibilityLabel="Delete story"
                  >
                    {storyDeleteBusy ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <Ionicons name="trash-outline" size={22} color="#fff" />
                    )}
                  </Pressable>
                ) : null}
                <Pressable onPress={closeStory} hitSlop={10}>
                  <Ionicons name="close" size={26} color="#fff" />
                </Pressable>
              </View>
            </View>
          </View>

          <View
            style={styles.storyViewerBody}
            onLayout={(e) =>
              setStoryViewport({
                width: Math.max(1, Math.round(e.nativeEvent.layout.width)),
                height: Math.max(1, Math.round(e.nativeEvent.layout.height))
              })
            }
          >
            {activeStory?.videoUrl ? (
              <ContainedAppVideo
                key={`story-${activeStory.id}`}
                uri={activeStory.videoUrl}
                shouldPlay={!storyHoldPaused && !storyViewersOpen && storyForwardBody == null}
                containerWidth={storyViewport.width || windowWidth}
                containerHeight={storyViewport.height || windowHeight}
                fit={activeStory.creativeMeta?.fit === "cover" ? "cover" : "contain"}
                isLooping={false}
                isMuted={false}
                useNativeControls={false}
                onStatusUpdate={onStoryVideoStatus}
              />
            ) : activeStory?.imageUrl ? (
              <Image
                style={styles.storyVideo}
                source={{ uri: activeStory.imageUrl }}
                resizeMode={activeStory.creativeMeta?.fit === "cover" ? "cover" : "contain"}
              />
            ) : null}
            <StoryTextOverlay meta={activeStory?.creativeMeta} />


            <View style={styles.storyTapZones} pointerEvents={storyViewersOpen ? "none" : "box-none"}>
              <Pressable
                style={styles.storyTapZone}
                onPress={prevStory}
                onLongPress={pauseStoryHold}
                onPressOut={resumeStoryHold}
                delayLongPress={220}
              />
              <Pressable
                style={styles.storyTapZone}
                onPress={nextStory}
                onLongPress={pauseStoryHold}
                onPressOut={resumeStoryHold}
                delayLongPress={220}
              />
            </View>
          </View>

          {isOwnActiveStory ? (
            <View style={[styles.storyBottomBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
              <Pressable style={styles.storyViewersBtn} onPress={openStoryViewersSheet}>
                <Ionicons name="eye-outline" size={20} color="#fff" />
                <Text style={styles.storyViewersBtnText}>
                  {storyViewersLoading ? "..." : `${storyViewersCount} viewer${storyViewersCount === 1 ? "" : "s"}`}
                </Text>
              </Pressable>
              <View style={{ flex: 1 }} />
              <Pressable
                style={styles.storyLikeBtn}
                onPress={openStoryForward}
                disabled={!activeStory?.id || activeStory.id <= 0}
                accessibilityLabel="Forward story"
              >
                <Ionicons name="paper-plane-outline" size={26} color="#fff" />
              </Pressable>
            </View>
          ) : (
            <View style={[styles.storyBottomBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
              <TextInput
                value={storyReplyDraft}
                onChangeText={(text) => {
                  if (!storyHoldPaused) pauseStoryHold();
                  setStoryReplyDraft(text);
                }}
                onFocus={pauseStoryHold}
                onBlur={() => {
                  if (!storyReplyDraft.trim()) resumeStoryHold();
                }}
                placeholder="Send message"
                placeholderTextColor="rgba(255,255,255,0.55)"
                style={styles.storyReplyInput}
                maxLength={500}
                returnKeyType="send"
                onSubmitEditing={() => void sendStoryReply()}
              />
              {storyReplyDraft.trim() ? (
                <Pressable
                  style={[styles.storyReplySend, storyReplyBusy ? styles.storyReplySendDisabled : null]}
                  disabled={storyReplyBusy}
                  onPress={() => void sendStoryReply()}
                  accessibilityLabel="Send reply"
                >
                  {storyReplyBusy ? (
                    <ActivityIndicator color="#111" size="small" />
                  ) : (
                    <Ionicons name="paper-plane" size={18} color="#111" />
                  )}
                </Pressable>
              ) : null}
              <Pressable
                style={styles.storyLikeBtn}
                onPress={() => void toggleActiveStoryLike()}
                disabled={storyLikeBusy}
                accessibilityLabel="Like story"
              >
                {storyLikeBusy ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Ionicons
                    name={activeStory?.id != null && storyLikedIds.has(activeStory.id) ? "heart" : "heart-outline"}
                    size={28}
                    color={activeStory?.id != null && storyLikedIds.has(activeStory.id) ? "#ff2d55" : "#fff"}
                  />
                )}
              </Pressable>
              {!storyReplyDraft.trim() ? (
                <Pressable
                  style={styles.storyLikeBtn}
                  onPress={openStoryForward}
                  disabled={!activeStory?.id || activeStory.id <= 0}
                  accessibilityLabel="Forward story"
                >
                  <Ionicons name="paper-plane-outline" size={26} color="#fff" />
                </Pressable>
              ) : null}
            </View>
          )}
        </KeyboardAvoidingView>

        <ForwardMessageModal
          visible={storyForwardBody != null}
          messageBody={storyForwardBody || ""}
          excludeUserId={Number(activeStory?.userId) || undefined}
          onClose={closeStoryForward}
          onSent={() => Alert.alert("Sent", "Story shared in chat.")}
        />

        <Modal visible={storyViewersOpen} transparent animationType="slide" onRequestClose={closeStoryViewersSheet}>
          <View style={styles.storyViewersModalRoot}>
            <Pressable style={styles.storyViewersBackdrop} onPress={closeStoryViewersSheet} />
            <View style={[styles.storyViewersSheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
              <View style={styles.storyViewersHandle} />
              <Text style={styles.storyViewersTitle}>
                Viewers · {storyViewersCount}
                {storyViewersLikesCount > 0 ? `  ·  ❤ ${storyViewersLikesCount}` : ""}
              </Text>
              {storyViewersLoading ? (
                <ActivityIndicator color={APP_LIME} style={{ marginTop: 18 }} />
              ) : (
                <FlatList
                  data={storyViewers}
                  keyExtractor={(item) => String(item.userId)}
                  style={styles.storyViewersList}
                  ListEmptyComponent={<Text style={styles.storyViewersEmpty}>No views yet</Text>}
                  renderItem={({ item }) => (
                    <View style={styles.storyViewerRow}>
                      <UserAvatar
                        uri={item.avatarUrl}
                        name={item.fullName}
                        size={40}
                        borderRadius={20}
                        fallbackBackgroundColor="#404040"
                        initialsColor="#fff"
                      />
                      <View style={styles.storyViewerRowText}>
                        <Text style={styles.storyViewerRowName} numberOfLines={1}>
                          {item.fullName}
                        </Text>
                        {item.username ? (
                          <Text style={styles.storyViewerRowUser} numberOfLines={1}>
                            @{String(item.username).replace(/^@+/, "")}
                          </Text>
                        ) : null}
                      </View>
                      {item.liked ? (
                        <Ionicons name="heart" size={22} color="#ff2d55" accessibilityLabel="Liked your story" />
                      ) : null}
                    </View>
                  )}
                />
              )}
            </View>
          </View>
        </Modal>
      </Modal>

      <Modal
        visible={!!activePost}
        animationType="fade"
        presentationStyle="fullScreen"
        statusBarTranslucent
        onRequestClose={() => setActivePost(null)}
      >
        <View style={styles.postViewerRoot}>
          <View style={styles.postViewerTop}>
            <Pressable onPress={() => setActivePost(null)} hitSlop={10}>
              <Ionicons name="close" size={28} color="#fff" />
            </Pressable>
          </View>
          {activePost?.videoUrl ? (
            <ContainedAppVideo
              uri={activePost.videoUrl}
              hlsUrl={activePost.hlsUrl}
              playbackUrl={activePost.playbackUrl}
              shouldPlay
              containerWidth={windowWidth}
              containerHeight={windowHeight}
              fit="contain"
              isLooping
              isMuted={false}
              useNativeControls
            />
          ) : postImageGallery(activePost).length > 1 ? (
            <FlatList
              data={postImageGallery(activePost)}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              keyExtractor={(uri, i) => `pv-${activePost!.id}-${i}-${uri.slice(-32)}`}
              style={{ flex: 1 }}
              renderItem={({ item: uri }) => (
                <View style={{ width: windowWidth, flex: 1, justifyContent: "center" }}>
                  <Image style={styles.postViewerVideo} source={{ uri }} resizeMode="contain" />
                </View>
              )}
            />
          ) : postImageGallery(activePost)[0] ? (
            <Image style={styles.postViewerVideo} source={{ uri: postImageGallery(activePost)[0] }} resizeMode="contain" />
          ) : (
            <View style={styles.postViewerFallback}>
              <Ionicons name="play-circle-outline" size={62} color="#fff" />
              <Text style={styles.postViewerFallbackText}>No video available for this post</Text>
            </View>
          )}
        </View>
      </Modal>

      <PostsReelViewerModal
        visible={!!reelModalViewer}
        posts={reelModalViewer?.posts ?? []}
        initialIndex={reelModalViewer?.initialIndex ?? 0}
        onClose={() => {
          setReelModalViewer(null);
          if (consumeReturnToNotifications()) {
            suppressNotificationSheet(false);
            requestOpenNotificationSheet();
          }
        }}
        onPostsChange={(nextPosts) => {
          const byId = new Map(nextPosts.map((p) => [p.id, p]));
          setPosts((prev) => prev.map((p) => byId.get(p.id) ?? p));
          setReelModalViewer((viewer) => {
            if (!viewer) return viewer;
            if (!nextPosts.length) return null;
            return {
              posts: nextPosts,
              initialIndex: Math.min(viewer.initialIndex, nextPosts.length - 1)
            };
          });
        }}
        followingPeers={followingSharePeers}
        onAddToStory={onAddReelToStory}
      />

      <ReelStoryComposerModal
        post={reelStoryComposerPost}
        onClose={() => setReelStoryComposerPost(null)}
        onShare={publishReelStory}
      />

      <Modal
        visible={!!likesSheetPost}
        transparent
        animationType="fade"
        onRequestClose={() => setLikesSheetPost(null)}
      >
        <View style={styles.commentsSheetRoot}>
          <Pressable style={styles.commentsSheetBackdrop} onPress={() => setLikesSheetPost(null)} />
          <View style={[styles.commentsSheetContainer, { height: Math.round(windowHeight * 0.5) }]}>
            <View style={[styles.commentsSheetPanel, { paddingBottom: Math.max(insets.bottom, 10) }]}>
              <View style={styles.commentsSheetHandle} />
              <View style={styles.commentsSheetHeader}>
                <Pressable
                  onPress={() => setLikesSheetPost(null)}
                  hitSlop={12}
                  style={styles.commentsCloseHit}
                  accessibilityRole="button"
                  accessibilityLabel="Close likes"
                >
                  <Ionicons name="chevron-down" size={28} color="#C9FF35" />
                </Pressable>
                <Text style={styles.commentsTitle}>{t("likes")}</Text>
                <View style={styles.commentsHeaderSpacer} />
              </View>
              {likesSheetLoading ? (
                <ActivityIndicator color="#C9FF35" style={{ marginTop: 24 }} />
              ) : likesSheetUsers.length === 0 ? (
                <Text style={styles.noCommentsText}>{t("noLikesYet")}</Text>
              ) : (
                <ScrollView style={styles.commentsListScroll} contentContainerStyle={styles.likesListInner}>
                  {likesSheetUsers.map((liker, idx) => (
                    <Pressable
                      key={`${liker.userId ?? "n"}-${liker.userName}-${idx}`}
                      style={styles.likesRow}
                      onPress={() => {
                        setLikesSheetPost(null);
                        navigateToPublicProfile({
                          userId: liker.userId,
                          userName: liker.userName,
                          avatarUrl: liker.avatarUrl ?? null
                        });
                      }}
                    >
                      <UserAvatar
                        uri={liker.avatarUrl}
                        name={liker.userName}
                        size={40}
                        borderRadius={20}
                        fallbackBackgroundColor="#3f3f46"
                        initialsColor="#fafafa"
                      />
                      <Text style={styles.likesRowName} numberOfLines={1}>
                        {displayPersonName(liker.userName)}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!activeCommentsPost}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveCommentsPost(null)}
      >
        <View style={styles.commentsSheetRoot}>
          <Pressable style={styles.commentsSheetBackdrop} onPress={() => setActiveCommentsPost(null)} />
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={[styles.commentsSheetContainer, { height: Math.round(windowHeight * 0.5) }]}
          >
            <View style={[styles.commentsSheetPanel, { paddingBottom: Math.max(insets.bottom, 10) }]}>
              <View style={styles.commentsSheetHandle} />
              <View style={styles.commentsSheetHeader}>
                <Pressable
                  onPress={() => setActiveCommentsPost(null)}
                  hitSlop={12}
                  style={styles.commentsCloseHit}
                  accessibilityRole="button"
                  accessibilityLabel="Close comments"
                >
                  <Ionicons name="chevron-down" size={28} color="#C9FF35" />
                </Pressable>
                <Text style={styles.commentsTitle}>{t("comments")}</Text>
                <View style={styles.commentsHeaderSpacer} />
              </View>

              <ScrollView
                style={styles.commentsListScroll}
                contentContainerStyle={styles.commentsListInner}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
              >
                {(() => {
                  if (!activeCommentsPost) {
                    return <Text style={styles.noCommentsText}>{t("noComments")}</Text>;
                  }
                  const pid = activeCommentsPost.id;
                  const allRaw = commentsByPost[pid] ?? [];
                  const all = inferParentFromMention(allRaw.map((x) => normalizeCommentRow(x as HomeCommentRow & Record<string, unknown>)));
                  if (all.length === 0) {
                    return <Text style={styles.noCommentsText}>{t("noComments")}</Text>;
                  }
                  const { roots, children } = buildCommentReplyTree(all);

                  const renderOneRow = (c: HomeCommentRow, depth: number) => {
                    const ikey = commentInteractionKey(pid, c.id);
                    const inter = commentInteractions[ikey] ?? { liked: false, disliked: false };
                    const likeCount = Math.max(0, Number(c.likes || 0) + (inter.liked ? 1 : 0));
                    const rel = formatCommentRelativeTime(c.createdAt);
                    const indent = Math.min(4, depth) * COMMENT_REPLY_INDENT;
                    return (
                      <View style={[styles.commentBlock, { marginLeft: indent }]}>
                        <View style={styles.commentRowInsta}>
                          <UserAvatar
                            uri={c.avatarUrl}
                            name={c.user}
                            size={36}
                            borderRadius={18}
                            style={styles.commentAvatar}
                            fallbackBackgroundColor="#3f3f46"
                            initialsColor="#fafafa"
                          />
                          <View style={styles.commentMainCol}>
                            <View style={styles.commentHeaderRow}>
                              <Pressable
                                onPress={() => {
                                  const commentUserId = Number(c.userId);
                                  const isOwn =
                                    (commentUserId > 0 && commentUserId === Number(user?.id)) ||
                                    normalizeIdentity(c.user) === normalizeIdentity(user?.fullName || "");
                                  if (isOwn) {
                                    navigateToMyProfile();
                                    return;
                                  }
                                  navigateToPublicProfile({
                                    userId: commentUserId > 0 ? commentUserId : undefined,
                                    userName: resolvePersonDisplayName({ fullName: c.user, fallback: c.user }),
                                    avatarUrl: c.avatarUrl ?? null
                                  });
                                }}
                                hitSlop={6}
                                accessibilityRole="button"
                              >
                                <Text style={styles.commentUserName} numberOfLines={1}>
                                  {c.user}
                                </Text>
                              </Pressable>
                              {rel ? <Text style={styles.commentTime}>{rel}</Text> : null}
                      </View>
                            <Text style={styles.commentBodyText}>{displayFeedCopy(c.text)}</Text>
                            <View style={styles.commentReplyRow}>
                              <Pressable hitSlop={6} onPress={() => onCommentReplyPress(c)} style={styles.commentReplyBtn}>
                                <Text style={styles.commentReplyText}>Reply</Text>
                              </Pressable>
                              {viewerOwnsComment(c) ? (
                                <Pressable hitSlop={6} onPress={() => confirmDeleteComment(pid, c)} style={styles.commentReplyBtn}>
                                  <Text style={styles.commentDeleteText}>Delete</Text>
                                </Pressable>
                              ) : null}
                            </View>
                      </View>
                          <View style={styles.commentActionsCol}>
                            <Pressable
                              hitSlop={8}
                              onPress={() => toggleCommentSheetLike(pid, c.id)}
                              style={styles.commentActionHit}
                            >
                              <Ionicons
                                name={inter.liked ? "heart" : "heart-outline"}
                                size={18}
                                color={inter.liked ? "#C9FF35" : "#9ca3af"}
                              />
                              <Text
                                style={[styles.commentActionCount, inter.liked ? styles.commentLikeCountActive : null]}
                              >
                                {likeCount}
                              </Text>
                            </Pressable>
                            <Pressable hitSlop={8} onPress={() => toggleCommentSheetDislike(pid, c.id)} style={styles.commentActionHit}>
                              <Ionicons
                                name={inter.disliked ? "thumbs-down" : "thumbs-down-outline"}
                                size={17}
                                color={inter.disliked ? "#f87171" : "#9ca3af"}
                              />
                            </Pressable>
                    </View>
                        </View>
                      </View>
                    );
                  };

                  const renderBranch = (c: HomeCommentRow, depth: number): React.ReactNode => {
                    const direct = children.get(String(c.id)) ?? [];
                    const needsMoreLink = direct.length > REPLY_PREVIEW_VISIBLE;
                    const expanded = !!expandedReplyThreads[String(c.id)];
                    const shown = needsMoreLink && !expanded ? direct.slice(0, REPLY_PREVIEW_VISIBLE) : direct;
                    const moreCount = needsMoreLink && !expanded ? direct.length - REPLY_PREVIEW_VISIBLE : 0;
                    const replyIndent = Math.min(4, depth + 1) * COMMENT_REPLY_INDENT;

                    return (
                      <React.Fragment key={c.id}>
                        {renderOneRow(c, depth)}
                        {shown.map((child) => renderBranch(child, depth + 1))}
                        {moreCount > 0 ? (
                          <Pressable
                            onPress={() => setExpandedReplyThreads((p) => ({ ...p, [String(c.id)]: true }))}
                            style={[styles.viewMoreCommentsWrap, { marginLeft: replyIndent, paddingLeft: 0 }]}
                          >
                            <View style={styles.viewMoreCommentsLine} />
                            <Text style={styles.viewMoreCommentsText}>
                              View {moreCount} more {moreCount === 1 ? "reply" : "replies"}
                            </Text>
                          </Pressable>
                        ) : null}
                        {needsMoreLink && expanded ? (
                          <Pressable
                            onPress={() => setExpandedReplyThreads((p) => ({ ...p, [String(c.id)]: false }))}
                            style={[styles.viewMoreCommentsWrap, { marginLeft: replyIndent, paddingLeft: 0 }]}
                          >
                            <View style={styles.viewMoreCommentsLine} />
                            <Text style={styles.hideRepliesText}>Hide replies</Text>
                          </Pressable>
                        ) : null}
                      </React.Fragment>
                    );
                  };

                  return <>{roots.map((r) => renderBranch(r, 0))}</>;
                })()}
              </ScrollView>

              {replyingTo ? (
                <View style={styles.replyingToBanner}>
                  <Text style={styles.replyingToBannerText} numberOfLines={1}>
                    Replying to @{String(replyingTo.user || "").replace(/^@/, "")}
                  </Text>
                  <Pressable hitSlop={8} onPress={() => setReplyingTo(null)} style={styles.replyingToCancel}>
                    <Text style={styles.replyingToCancelText}>{t("replyCancel")}</Text>
                  </Pressable>
                </View>
              ) : null}

              <CommentComposerBar
                value={commentDraft}
                onChangeText={setCommentDraft}
                onSubmit={submitComment}
                placeholder={commentPlaceholderForPost(
                  activeCommentsPost,
                  replyingTo ? String(replyingTo.user || "") : null,
                  t
                )}
                avatarUri={user?.avatarUrl}
                avatarName={user?.fullName || "You"}
                submitting={commentSubmitting}
              />
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <PostOptionsSheet
        visible={!!activeReelOptionsPost}
        post={activeReelOptionsPost}
        onClose={() => setActiveReelOptionsPost(null)}
        isOwnPost={!!activeReelOptionsPost && viewerOwnsPost(activeReelOptionsPost, user)}
        isBlocked={
          !!activeReelOptionsPost && isUserBlocked(Number(activeReelOptionsPost.userId), blockedUsers)
        }
        isSaved={!!activeReelOptionsPost?.viewerHasSaved}
        saveBusy={!!activeReelOptionsPost && !!saveBusyByPostId[activeReelOptionsPost.id]}
        onToggleSave={
          activeReelOptionsPost
            ? async () => {
                await togglePostSave(activeReelOptionsPost);
                setActiveReelOptionsPost(null);
              }
            : undefined
        }
        onCopyLink={
          activeReelOptionsPost
            ? () => {
                void onCopyPostLink(activeReelOptionsPost);
              }
            : undefined
        }
        onNotInterested={
          activeReelOptionsPost
            ? () => {
                onNotInterestedInPost(activeReelOptionsPost);
              }
            : undefined
        }
        onReport={() => {
          if (activeReelOptionsPost) onReportPost(activeReelOptionsPost);
        }}
        onBlock={
          activeReelOptionsPost && !viewerOwnsPost(activeReelOptionsPost, user)
            ? () => onBlockUserFromPost(activeReelOptionsPost)
            : undefined
        }
        onUnblock={
          activeReelOptionsPost && !viewerOwnsPost(activeReelOptionsPost, user)
            ? () => onUnblockUserFromPost(activeReelOptionsPost)
            : undefined
        }
        onDelete={
          activeReelOptionsPost && viewerOwnsPost(activeReelOptionsPost, user)
            ? () => confirmDeleteOwnPost(activeReelOptionsPost)
            : undefined
        }
      />

      <PostReportSheet
        visible={!!reportTargetPost}
        post={reportTargetPost}
        onClose={() => setReportTargetPost(null)}
        onBlockAuthor={(post) => onBlockUserFromPost(post)}
      />

      <PostShareSheet
        visible={!!sharePost}
        post={sharePost}
        onClose={() => setSharePost(null)}
        onAddToStory={onAddReelToStory}
        followingPeers={followingSharePeers}
      />

      <PostRepostSheet
        visible={!!repostPost}
        post={repostPost}
        onClose={() => setRepostPost(null)}
        onRepostChange={applyRepostState}
      />

      <LiveStreamViewerModal
        post={watchingLivePost}
        onClose={() => setWatchingLivePost(null)}
        canDeletePost={(post) => viewerOwnsPost(post, user)}
        onDeletePost={confirmDeleteOwnPost}
        onLiveEnded={(postId, update) => {
          setPosts((prev) =>
            prev.map((p) =>
              p.id === postId
                ? { ...p, ...(update || {}), liveStatus: "ended" as const, liveViewerCount: 0, liveEndedAt: new Date().toISOString() }
                : p
            )
          );
          setWatchingLivePost(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  screenDark: { backgroundColor: "#121412" },
  reelsColumn: { flex: 1, minHeight: 0, flexDirection: "column" },
  homeTopChrome: { flexGrow: 0, flexShrink: 0 },
  storyRowScrollCompact: {
    flexGrow: 0,
    flexShrink: 0,
    maxHeight: 118
  },
  storyRowScrollCompactShort: {
    maxHeight: 98
  },
  reelSlot: {
    flex: 1,
    minHeight: 0
  },
  reelsColumnImmersive: {
    backgroundColor: APP_DARK_BG
  },
  reelImmersiveSlot: {
    flex: 1,
    minHeight: 0,
    backgroundColor: APP_DARK_BG
  },
  reelFrame: {
    flex: 1,
    overflow: "hidden",
    backgroundColor: APP_DARK_BG
  },
  reelFrameCard: {
    marginHorizontal: 8,
    marginTop: 6,
    marginBottom: 6,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.18)"
  },
  reelFramePlaceholder: { flex: 1, backgroundColor: APP_DARK_BG },
  reelFrameList: { flex: 1 },
  reelPage: {
    backgroundColor: APP_DARK_BG,
    overflow: "hidden"
  },
  reelViewerTopChrome: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    zIndex: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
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
  reelGradient: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 280,
    zIndex: 1
  },
  reelLikeBurstLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 3,
    overflow: "hidden"
  },
  reelCreativeFilterLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1.5
  },
  reelCreativeTextWrap: {
    position: "absolute",
    top: "17%",
    left: 14,
    right: 14,
    zIndex: 1.7,
    alignItems: "center"
  },
  reelCreativeText: {
    maxWidth: "90%",
    fontSize: 20,
    fontWeight: "900",
    textAlign: "center",
    textShadowColor: "rgba(0,0,0,0.7)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3
  },
  reelCreativeTextBg: {
    backgroundColor: "rgba(0,0,0,0.58)",
    borderRadius: 8,
    overflow: "hidden",
    paddingHorizontal: 8,
    paddingVertical: 4
  },
  reelMuteFeedbackLayer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 14
  },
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
    backgroundColor: "rgba(10,14,11,0.28)",
    gap: 12,
    zIndex: 6
  },
  reelPauseGlassCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "rgba(14, 18, 15, 0.72)",
    borderWidth: 1.5,
    borderColor: "rgba(201, 255, 53, 0.62)",
    alignItems: "center",
    justifyContent: "center"
  },
  reelPausePlayIcon: {
    marginLeft: 4
  },
  reelPauseMutedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(14, 18, 15, 0.72)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5
  },
  reelPauseMutedText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700"
  },
  reelPauseMuteIcon: {
    marginBottom: 16,
    opacity: 0.95
  },
  reelTopOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    zIndex: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingRight: 14
  },
  reelTopBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(14, 18, 15, 0.64)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.34)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999
  },
  reelTopBadgeText: {
    color: "#f4fbe8",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.9
  },
  reelTopActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  reelTopGlassBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(14, 18, 15, 0.64)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    alignItems: "center",
    justifyContent: "center"
  },
  reelTopGlassBtnActive: {
    borderColor: "rgba(201, 255, 53, 0.6)",
    backgroundColor: "rgba(201, 255, 53, 0.16)"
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
  reelRepostMeta: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8
  },
  reelUserFollowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flexWrap: "nowrap",
    minWidth: 0,
    width: "100%"
  },
  reelUserNamePress: {
    flex: 1,
    flexShrink: 1,
    minWidth: 44,
    minHeight: 44,
    justifyContent: "center"
  },
  reelAvatarCircle: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    borderRadius: 22,
    overflow: "hidden"
  },
  reelAvatarSqText: { color: "#fff", fontWeight: "800", fontSize: 17 },
  reelUserName: {
    color: "#f8fafc",
    fontWeight: "800",
    fontSize: 16,
    letterSpacing: 0.1,
    textShadowColor: "rgba(0,0,0,0.75)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3
  },
  reelFollowBtn: {
    flexShrink: 0,
    alignSelf: "center",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderWidth: 1
  },
  reelFollowFollowing: {
    backgroundColor: "rgba(14, 18, 15, 0.56)",
    borderColor: "rgba(201, 255, 53, 0.65)"
  },
  reelFollowRequested: {
    backgroundColor: "rgba(255,255,255,0.16)",
    borderColor: "rgba(255,255,255,0.35)"
  },
  reelFollowDefault: {
    backgroundColor: "#C9FF35",
    borderColor: "#C9FF35"
  },
  reelFollowBtnText: { fontWeight: "800", fontSize: 12 },
  reelFollowBtnTextLime: { color: "#C9FF35" },
  reelFollowBtnTextMuted: { color: "rgba(255,255,255,0.92)" },
  reelFollowBtnTextOnDark: { color: "#121412" },
  reelMusicRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginTop: 10,
    alignSelf: "flex-start",
    maxWidth: "100%",
    backgroundColor: "rgba(14, 18, 15, 0.64)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  reelMusicText: {
    color: "rgba(255,255,255,0.95)",
    fontSize: 12,
    fontWeight: "700",
    flexShrink: 1
  },
  reelCaptionDark: {
    color: "rgba(255,255,255,0.96)",
    fontSize: 14,
    fontWeight: "600",
    marginTop: 10,
    lineHeight: 20,
    textShadowColor: "rgba(0,0,0,0.75)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3
  },
  reelActionsCol: { alignItems: "center", gap: 11, paddingBottom: 2, width: 50 },
  reelActionsColCompact: { gap: 5, width: 44 },
  reelActionItem: { alignItems: "center", gap: 4 },
  reelActionItemCompact: { gap: 2 },
  reelActionGlassBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(14, 18, 15, 0.6)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    alignItems: "center",
    justifyContent: "center"
  },
  reelActionGlassBtnCompact: {
    width: 34,
    height: 34,
    borderRadius: 17
  },
  reelActionGlassBtnActive: {
    backgroundColor: "rgba(201, 255, 53, 0.16)",
    borderColor: "rgba(201, 255, 53, 0.55)"
  },
  reelActionCount: {
    color: "#fff",
    fontSize: 11,
    fontWeight: "800",
    textShadowColor: "rgba(0,0,0,0.7)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2
  },
  reelActionCountLiked: { color: "#C9FF35" },
  reelDiscThumb: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: "#C9FF35",
    marginTop: 4,
    backgroundColor: "#1b241d"
  },
  reelDiscThumbCompact: {
    width: 30,
    height: 30,
    borderRadius: 15,
    marginTop: 2
  },
  reelDiscThumbPlaceholder: { alignItems: "center", justifyContent: "center" },
  reelSeekWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 0,
    alignItems: "stretch",
    zIndex: 12
  },
  reelSeekTrack: {
    width: "100%",
    height: 5,
    borderRadius: 0,
    backgroundColor: "rgba(0,0,0,0.42)",
    overflow: "hidden"
  },
  reelSeekFill: {
    height: "100%",
    backgroundColor: "#C9FF35"
  },
  storyRowWrapDark: {
    backgroundColor: "#161916"
  },
  storyNameDark: { fontSize: 11, color: "#e2e8f0", marginTop: 5, fontWeight: "600", textAlign: "center", width: "100%" },
  storyRingSuggest: { backgroundColor: "#3b82f6" },
  storySuggestPress: { alignItems: "center" },
  suggestAddBadge: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#3b82f6",
    borderWidth: 2,
    borderColor: "#fff",
    alignItems: "center",
    justifyContent: "center"
  },
  suggestAddBadgeDone: { backgroundColor: "#2e3842" },
  homeTopTabsBarDark: {
    paddingTop: 4,
    paddingBottom: 2,
    backgroundColor: "#161916"
  },
  homeTopTabsBarCompact: {
    paddingBottom: 0
  },
  homeTopTabsSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(255,255,255,0.1)"
  },
  homeTopTabsBarLight: {
    backgroundColor: "#f2f3f5",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(0,0,0,0.12)"
  },
  homeTopTabsRowDark: {
    flexDirection: "row",
    paddingHorizontal: 8,
    paddingTop: 4,
    paddingBottom: 4,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "space-between"
  },
  homeTopTabsRowCompact: {
    paddingTop: 2,
    paddingBottom: 2,
    minHeight: 32
  },
  homeTopTabPressablePressed: { opacity: 0.85 },
  homeTopTabPillDark: {
    height: 32,
    paddingHorizontal: 16,
    borderRadius: 999,
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    justifyContent: "center"
  },
  homeTopTabPillSchemesDark: {
    backgroundColor: "rgba(201, 255, 53, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.24)"
  },
  homeTopTabPillActiveDark: {
    minWidth: 86,
    height: 32,
    paddingTop: 7,
    paddingBottom: 7,
    paddingLeft: 20,
    paddingRight: 20,
    borderRadius: 999,
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.45)",
    overflow: "hidden"
  },
  homeTopTabTextDark: {
    fontSize: 14,
    color: "#ffffff",
    fontWeight: "600",
    lineHeight: 16,
    textAlign: "center"
  },
  homeTopTabTextSchemesDark: {
    color: APP_LIME,
    fontWeight: "700"
  },
  homeTopTabTextActivePillDark: { color: "#C9FF35", fontWeight: "700", lineHeight: 16, textAlign: "center" },
  feedBottomDark: { backgroundColor: APP_DARK_BG, paddingTop: 4 },
  emptyTabWrapDark: {
    marginHorizontal: 12,
    marginTop: 18,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#333",
    backgroundColor: "#1a1a1a",
    paddingVertical: 16,
    paddingHorizontal: 14,
    alignItems: "center"
  },
  emptyTabTitleDark: { fontWeight: "900", color: "#C9FF35", fontSize: 15 },
  emptyTabSubDark: { marginTop: 6, color: "rgba(255,255,255,0.65)", fontWeight: "600" },
  storyRow: {
    paddingHorizontal: 8,
    paddingTop: 4,
    paddingBottom: 4,
    gap: 10
  },
  storyRowWrap: {
    backgroundColor: "#161916"
  },
  storyItem: { alignItems: "center", width: 70 },
  storyRing: {
    width: 66,
    height: 66,
    borderRadius: 33,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  storyRingNew: { backgroundColor: "#C9FF35" },
  storyRingViewed: { backgroundColor: "rgba(255,255,255,0.28)" },
  storyRingEmptyDark: {
    backgroundColor: "transparent",
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.28)"
  },
  storyRingEmptyLight: {
    backgroundColor: "transparent",
    borderWidth: 2,
    borderColor: "rgba(0,0,0,0.14)"
  },
  storyInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: "#111315",
    alignItems: "center",
    justifyContent: "center",
    overflow: "visible"
  },
  storyAvatarFill: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden"
  },
  storyAvatarInitial: { fontSize: 28, fontWeight: "600" },
  storyAvatarImage: { width: 56, height: 56, borderRadius: 28 },
  storyInitial: { fontSize: 18, fontWeight: "700", color: "#1f2c29" },
  yourStoryPlusBadge: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#C9FF35",
    borderWidth: 2,
    borderColor: "#fff",
    alignItems: "center",
    justifyContent: "center"
  },
  storyName: { fontSize: 11, color: "#e2e8f0", marginTop: 5, fontWeight: "600", textAlign: "center", width: "100%" },
  homeTopTabsRow: {
    flexDirection: "row",
    paddingHorizontal: 4,
    paddingTop: 8,
    paddingBottom: 10,
    justifyContent: "space-between",
    alignItems: "center"
  },
  homeTopTabPressable: { flex: 1, alignItems: "center", justifyContent: "center" },
  homeTopTabPill: {
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 7
  },
  homeTopTabPillActive: { backgroundColor: "#303132" },
  homeTopTabText: { fontSize: 14, color: "#374151", fontWeight: "500" },
  homeTopTabTextActive: { color: "#C9FF35", fontWeight: "700" },
  feedBottom: { paddingBottom: 100, backgroundColor: "#121412" },
  feedLoadMoreFooter: { paddingVertical: 18, alignItems: "center" },
  postCard: {
    backgroundColor: "#1B1F1B",
    marginHorizontal: 10,
    marginTop: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
    paddingBottom: 12
  },
  repostHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 10
  },
  repostHeaderText: {
    color: "#a8b3af",
    fontSize: 13,
    fontWeight: "700"
  },
  repostQuote: {
    color: "#f8fafc",
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 2,
    fontWeight: "600"
  },
  postTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10
  },
  postTopActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  followChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.5)",
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    paddingHorizontal: 12,
    paddingVertical: 5
  },
  followChipText: { color: APP_LIME, fontWeight: "800", fontSize: 12 },
  postUserRow: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0, marginRight: 8 },
  postUserNamePress: { flex: 1, minWidth: 0, minHeight: 36, justifyContent: "center" },
  userAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  userAvatarText: { color: "#121412", fontWeight: "700" },
  userName: { color: "#f8fafc", fontWeight: "700", fontSize: 14 },
  timeText: { color: "#94a3b8", fontWeight: "500" },
  postMedia: {
    width: "100%",
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative"
  },
  video: {
    width: "100%",
    height: "100%"
  },
  videoTapArea: {
    width: "100%",
    height: "100%"
  },
  videoPreviewPlayBadge: {
    position: "absolute",
    right: 10,
    bottom: 10,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center"
  },
  postActionsRow: {
    marginTop: 10,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  postActionsLeft: { flexDirection: "row", alignItems: "center" },
  postActionIconBtn: { marginRight: 14 },
  postCarouselDots: {
    position: "absolute",
    bottom: 10,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "center",
    gap: 5
  },
  postCarouselDot: {
    width: 6,
    height: 6,
    borderRadius: 3
  },
  postCarouselDotActive: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#C9FF35"
  },
  postCarouselDotInactive: {
    backgroundColor: "rgba(255,255,255,0.45)"
  },
  reelCarouselDots: { bottom: 88 },
  storyViewerRoot: { flex: 1, backgroundColor: APP_DARK_BG },
  storyViewerTopChrome: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    zIndex: 4
  },
  storyProgressRow: { flexDirection: "row", gap: 6, paddingHorizontal: 10, paddingTop: 4 },
  storyProgressTrack: { flex: 1, height: 2.5, backgroundColor: "rgba(255,255,255,0.25)", borderRadius: 2, overflow: "hidden" },
  storyProgressFill: { height: "100%", backgroundColor: "#fff" },
  storyViewerTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4 },
  storyViewerUser: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 },
  storyViewerAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: APP_LIME, alignItems: "center", justifyContent: "center" },
  storyViewerAvatarText: { color: "#fff", fontWeight: "800" },
  storyViewerMeta: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 },
  storyViewerName: { color: "#fff", fontWeight: "800", flexShrink: 1 },
  storyViewerTime: { color: "rgba(255,255,255,0.72)", fontWeight: "600", fontSize: 13, flexShrink: 0 },
  storyViewerBody: {
    flex: 1,
    minHeight: 0,
    width: "100%",
    alignSelf: "stretch",
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: APP_DARK_BG
  },
  storyVideo: {
    width: "100%",
    height: "100%",
    ...(Platform.OS === "web" ? ({ maxWidth: "100%" } as const) : null)
  },
  storyTapZones: { ...StyleSheet.absoluteFillObject, flexDirection: "row" },
  storyTapZone: { flex: 1 },
  storyViewerTopActions: { flexDirection: "row", alignItems: "center", gap: 16 },
  storyBottomBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    backgroundColor: "transparent"
  },
  storyViewersBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4
  },
  storyViewersBtnText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  storyReplyInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 88,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.45)",
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: "#fff",
    fontSize: 15
  },
  storyReplySend: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  storyReplySendDisabled: { opacity: 0.45 },
  storyLikeBtn: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center"
  },
  storyViewersModalRoot: { flex: 1, justifyContent: "flex-end" },
  storyViewersBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.45)" },
  storyViewersSheet: {
    backgroundColor: "#1a1a1a",
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingTop: 8,
    paddingHorizontal: 16,
    maxHeight: "55%"
  },
  storyViewersHandle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
    marginBottom: 12
  },
  storyViewersTitle: { color: "#fff", fontWeight: "800", fontSize: 16, marginBottom: 10 },
  storyViewersList: { maxHeight: 360 },
  storyViewersEmpty: { color: "rgba(255,255,255,0.55)", textAlign: "center", paddingVertical: 28 },
  storyViewerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10
  },
  storyViewerRowText: { flex: 1, minWidth: 0 },
  storyViewerRowName: { color: "#fff", fontWeight: "700", fontSize: 15 },
  storyViewerRowUser: { color: "rgba(255,255,255,0.55)", fontSize: 13, marginTop: 2 },
  postViewerRoot: { flex: 1, backgroundColor: APP_DARK_BG },
  postViewerTop: {
    position: "absolute",
    top: 44,
    right: 14,
    zIndex: 10
  },
  postViewerVideo: { width: "100%", height: "100%" },
  postViewerFallback: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  postViewerFallbackText: { color: "rgba(255,255,255,0.8)" },
  likes: { marginTop: 8, paddingHorizontal: 12, fontWeight: "700", color: "#f8fafc", fontSize: 13 },
  postMusicRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 6,
    paddingHorizontal: 12
  },
  postMusicText: { color: "#a8b3af", fontSize: 12, fontWeight: "600", flex: 1 },
  caption: { marginTop: 4, paddingHorizontal: 12, color: "#e2e8f0", lineHeight: 20, fontSize: 13 },
  captionUser: { fontWeight: "700", color: "#ffffff" },
  friendLikeMeta: { marginTop: 4, paddingHorizontal: 12, color: "#a8b3af", fontSize: 12, fontWeight: "700" },
  comments: { marginTop: 4, paddingHorizontal: 12, color: "#94a3b8", fontSize: 13 },
  emptyTabWrap: {
    marginHorizontal: 12,
    marginTop: 18,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "#1B1F1B",
    paddingVertical: 18,
    paddingHorizontal: 14,
    alignItems: "center"
  },
  emptyTabTitle: { fontWeight: "900", color: APP_LIME, fontSize: 15 },
  emptyTabSub: { marginTop: 6, color: "#a8b3af", fontWeight: "600" }
  ,
  commentsSheetRoot: {
    flex: 1
  },
  commentsSheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "transparent"
  },
  commentsSheetContainer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    width: "100%"
  },
  commentsSheetPanel: {
    flex: 1,
    backgroundColor: "#1a1b1c",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 14,
    paddingTop: 4,
    overflow: "hidden"
  },
  commentsSheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#52525b",
    alignSelf: "center",
    marginBottom: 10
  },
  commentsSheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#303236",
    paddingBottom: 10
  },
  commentsCloseHit: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center"
  },
  commentsHeaderSpacer: {
    width: 40,
    height: 40
  },
  commentsTitle: {
    color: "#C9FF35",
    fontSize: 16,
    fontWeight: "800",
    textAlign: "center",
    flex: 1
  },
  commentsListScroll: { flex: 1, minHeight: 0 },
  commentsListInner: { paddingBottom: 12, gap: 14 },
  likesListInner: { paddingBottom: 12, gap: 4 },
  likesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 4
  },
  likesRowName: { flex: 1, color: "#fafafa", fontSize: 14, fontWeight: "700" },
  noCommentsText: { color: "#C9FF35", textAlign: "center", marginTop: 16, fontWeight: "700" },
  commentBlock: { marginBottom: 2 },
  commentRowInsta: { flexDirection: "row", alignItems: "flex-start" },
  commentAvatar: {
    marginRight: 10
  },
  commentMainCol: { flex: 1, minWidth: 0, paddingRight: 6 },
  commentHeaderRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  commentUserName: { color: "#fafafa", fontSize: 13, fontWeight: "800", flexShrink: 1, minWidth: 0 },
  commentTime: { color: "#9ca3af", fontSize: 12, fontWeight: "600" },
  commentBodyText: { color: "#e4e4e7", fontSize: 13, lineHeight: 18, marginTop: 4 },
  commentReplyBtn: { alignSelf: "flex-start", marginTop: 8 },
  commentReplyText: { color: "#a1a1aa", fontSize: 12, fontWeight: "700" },
  commentActionsCol: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 2,
    marginLeft: 4,
    alignSelf: "flex-start"
  },
  commentActionHit: { flexDirection: "row", alignItems: "center", gap: 4, minWidth: 24 },
  commentActionCount: { color: "#9ca3af", fontSize: 11, fontWeight: "700" },
  commentLikeCountActive: { color: "#C9FF35" },
  viewMoreCommentsWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 4,
    marginBottom: 4,
    paddingLeft: 46
  },
  viewMoreCommentsLine: {
    width: 22,
    height: 1,
    backgroundColor: "#52525b"
  },
  viewMoreCommentsText: { color: "#a1a1aa", fontSize: 12, fontWeight: "700" },
  hideRepliesText: { color: "#71717a", fontSize: 12, fontWeight: "700" },
  replyingToBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderTopWidth: 1,
    borderTopColor: "#303236",
    backgroundColor: "rgba(184,255,55,0.08)"
  },
  replyingToBannerText: { flex: 1, color: "#C9FF35", fontSize: 12, fontWeight: "800" },
  replyingToCancel: { paddingVertical: 4, paddingHorizontal: 6 },
  replyingToCancelText: { color: "#a1a1aa", fontSize: 12, fontWeight: "700" },
  emojiRow: {
    borderTopWidth: 1,
    borderTopColor: "#303236",
    paddingTop: 8,
    flexDirection: "row",
    justifyContent: "space-between"
  },
  emojiText: { fontSize: 16 },
  commentInputRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8
  },
  commentInputAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#d1d5db",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4
  },
  commentInput: {
    flex: 1,
    minHeight: 72,
    maxHeight: 140,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#f9fafb",
    color: "#111827",
    fontSize: 14,
    lineHeight: 20
  },
  commentSendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#C9FF35",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4
  },
  commentSendBtnDisabled: { opacity: 0.45 },
  commentReplyRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 4 },
  commentDeleteText: { color: "#f87171", fontSize: 12, fontWeight: "700" },
  reelOptionsSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: "#262626",
    borderTopWidth: 1,
    borderColor: "#343b43",
    paddingHorizontal: 14,
    paddingTop: 8,
    gap: 10
  },
  reelOptionsTitle: { color: "#eef4f8", fontSize: 16, fontWeight: "900", paddingBottom: 4 },
  reelOptionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#303842"
  },
  reelOptionIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#2a3139"
  },
  reelOptionTextCol: { flex: 1, minWidth: 0 },
  reelOptionTitle: { color: "#f8fafc", fontSize: 14, fontWeight: "900" },
  reelOptionTitleDanger: { color: "#ff8f8f" },
  reelOptionSub: { color: "#97a0a8", fontSize: 11, fontWeight: "700", marginTop: 3 },
  shareBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end"
  },
  /** Bottom sheet host: dim tap layer + sheet as siblings so row Pressables receive presses on web. */
  reelOptionsModalRoot: {
    flex: 1,
    justifyContent: "flex-end"
  },
  reelOptionsDimTap: {
    backgroundColor: "rgba(0,0,0,0.5)"
  },
  shareSheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    backgroundColor: "#262626",
    borderTopWidth: 1,
    borderColor: "#343b43",
    paddingHorizontal: 10,
    paddingTop: 8
  },
  shareHandle: {
    width: 52,
    height: 3,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 8,
    backgroundColor: "#C9FF35"
  },
  shareSearchRow: {
    height: 38,
    borderRadius: 10,
    backgroundColor: "#29303a",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    gap: 8
  },
  shareSearchInput: { flex: 1, color: "#eef4f8", fontSize: 12, fontWeight: "600" },
  shareSearchAction: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#222933"
  },
  sharePeopleRow: {
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10
  },
  sharePersonItem: { width: 62, alignItems: "center", gap: 6 },
  sharePersonAvatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#343b43",
    borderWidth: 1,
    borderColor: "#4a525c"
  },
  sharePersonAvatarText: { color: "#C9FF35", fontWeight: "900", fontSize: 16 },
  sharePersonName: { color: "#d5dde4", fontSize: 10, fontWeight: "700", maxWidth: 62, textAlign: "center" },
  shareNoPeopleText: { color: "#97a0a8", fontSize: 12, fontWeight: "700", paddingVertical: 18, paddingHorizontal: 8 },
  shareFooterRow: {
    borderTopWidth: 1,
    borderTopColor: "#343b43",
    paddingTop: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8
  },
  shareFooterAction: { alignItems: "center", gap: 6, flex: 1 },
  shareFooterIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#2a3139",
    alignItems: "center",
    justifyContent: "center"
  },
  shareFooterText: { color: "#c7ced5", fontSize: 9, fontWeight: "700", textAlign: "center" }
});
