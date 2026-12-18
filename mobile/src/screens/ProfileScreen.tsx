import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  ActivityIndicator,
  FlatList,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFloatingTopChromeInset } from "../theme/topChromeInset";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { DeactivatedContentPlaceholder, DeactivatedChromeWrap, useIsAccountDeactivated } from "../components/DeactivatedAccountGate";
import { useAuth } from "../auth/AuthContext";
import { UserAvatar } from "../components/UserAvatar";
import { PresenceDot } from "../components/PresenceAvatar";
import { StoryRingAvatar } from "../components/StoryRingAvatar";
import { SvgAssetIcon } from "../components/SvgAssetIcon";
import { useLanguage } from "../localization/LanguageContext";
import { resolvePersonDisplayName, looksLikePhoneNumber, formatProfileHandle, isChosenUsername } from "../localization/feedDisplay";
import {
  fetchHomePosts,
  fetchResharedHomePosts,
  fetchSavedHomePosts,
  fetchMyHomePosts,
  fetchUserHomePosts,
  fetchProfileStats,
  fetchPublicSocialLists,
  fetchMutualConnections,
  fetchSocialNetwork,
  fetchTaggedHomePosts,
  getWebAppOrigin,
  HomePost,
  type MutualConnectionInfo,
  deleteHomePost,
  removeFollower,
  respondToFollowRequest,
  sendFollowRequest,
  sendDirectMessage,
  unfollowUser,
  blockUser,
  unblockUser,
  fetchHomeStoriesForUser,
  type FollowStatus
} from "../services/api";
import { publishActiveStories } from "../navigation/storyActivityBridge";
import {
  getLocalFollowCountsByIdentity,
  getLocalFollowEdgesForServerSync,
  getLocalFollowNetworkByIdentity,
  getLocalFollowNotificationsByIdentity,
  removeLocalFollowByIdentity,
  removeLocalFollowRecordsByIds,
  sendLocalFollowRequestByIdentity
} from "../social/localFollowStore";
import { clearProfilePostsCache, readProfilePostsCache, writeProfilePostsCache } from "../social/profilePostsCache";
import { clearHomeFeedCache, removePostFromHomeFeedCache } from "../social/homeFeedCache";
import { emitPostDeleted, subscribePostDeleted } from "../navigation/postDeletedBridge";
import {
  forgetBlockedUser,
  isUserBlocked,
  loadBlockedUsers,
  rememberBlockedUser,
  subscribeBlockedUsersChanged
} from "../social/blockedUsers";
import type { BlockedUser } from "../services/api";
import { navigateToEditProfile, navigateToHome, navigateToMyProfile, navigateToPublicProfile } from "../navigation/navigationRef";
import { useAndroidScreenBack } from "../navigation/useAndroidScreenBack";
import { PostsReelViewerModal } from "../components/PostsReelViewerModal";
import { UserReportSheet } from "../components/UserReportSheet";
import { ReelGridTile } from "../components/ReelGridTile";
import { useReelGridAutoplay } from "../hooks/useReelGridAutoplay";
import { formatMutualConnectionLabel } from "../social/formatMutualConnection";
import { APP_LIME } from "../theme/appColors";
import { stripLegacyCloudinaryUrl } from "../utils/mediaUrls";
import { isReelPost, reelGridStillUri, reelGridTileBackground, REEL_GRID_TILE_A, REEL_GRID_TILE_B } from "../utils/reelGrid";
import { hydrateReelPreviews } from "../utils/reelPreviewThumb";
import { isLivePost, livePostHasReplayMedia } from "./live/livePostUtils";

const PAGE_BG = "#121412";
const SURFACE = "#1B1F1B";
const SURFACE_ALT = "rgba(255,255,255,0.08)";
const TEXT = "#ffffff";
const LIME = APP_LIME;
const PROFILE_HEADER_HEIGHT = 58;
const PROFILE_HEADER_MAX_WIDTH = 430;
const PROFILE_TAB_ICON = 22;

const PROFILE_ASSETS = {
  menu: require("../../assets/menu-icon.svg")
} as const;

const PROFILE_TAB_ICONS: Record<
  GalleryTab,
  { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap }
> = {
  Posts: { active: "grid", inactive: "grid-outline" },
  Reels: { active: "film", inactive: "film-outline" },
  Reshared: { active: "repeat", inactive: "repeat-outline" },
  Tagged: { active: "person-circle", inactive: "person-circle-outline" },
  Bookmarks: { active: "bookmark", inactive: "bookmark-outline" }
};

type GalleryTab = "Posts" | "Reels" | "Reshared" | "Tagged" | "Bookmarks";

function profileTileBackground(index: number) {
  return reelGridTileBackground(index, 3);
}

function normalizeProfileName(value: string) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function postBelongsToProfileUser(
  post: HomePost,
  user: { id?: number | string; fullName?: string | null; username?: string | null; email?: string | null }
) {
  const uid = Number(user.id);
  if (uid > 0 && Number(post.userId) === uid) return true;
  const names = [user.fullName, user.username, user.email?.split("@")[0]]
    .map((v) => normalizeProfileName(String(v || "")))
    .filter(Boolean);
  const postName = normalizeProfileName(post.userName || "");
  return postName.length > 0 && names.some((name) => name === postName);
}

function pickDefaultGalleryTab(_posts: HomePost[]): GalleryTab {
  return "Posts";
}

function safeHandle(name: string) {
  const base = String(name || "user")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `@${base || "user_farmer"}`;
}

function formatStatCount(value: number) {
  return String(Math.max(0, Math.floor(Number(value) || 0)));
}

export function ProfileScreen({ route: routeProp }: { route?: any }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const navRoute = useRoute();
  const route = routeProp ?? navRoute;
  const isPublicProfileView = navRoute.name === "PublicProfile";
  useAndroidScreenBack(
    useCallback(() => {
      if (isPublicProfileView) {
        if (navigation.canGoBack()) navigation.goBack();
        return true;
      }
      const parent = navigation.getParent();
      if (parent) {
        navigateToHome();
        return true;
      }
      return false;
    }, [navigation, isPublicProfileView])
  );
  const publicUserId = isPublicProfileView ? (route.params?.userId as number | undefined) : undefined;
  const publicUserName = isPublicProfileView ? String(route.params?.userName || "") : "";
  const publicUserKey = isPublicProfileView ? (route.params?.userKey as string | undefined) : undefined;
  const publicAvatarFromRoute = isPublicProfileView ? (route.params?.avatarUrl as string | null | undefined) : undefined;
  const { width, height: windowHeight } = useWindowDimensions();
  const floatingTopInset = useFloatingTopChromeInset();
  const { user, token, signOut, refreshUser } = useAuth();
  const isAccountDeactivated = useIsAccountDeactivated();
  const { t } = useLanguage();
  const [publicUsername, setPublicUsername] = useState<string | null>(null);
  const [publicFullName, setPublicFullName] = useState<string | null>(null);
  const [publicFollowStatus, setPublicFollowStatus] = useState<FollowStatus>("none");
  const [publicReverseStatus, setPublicReverseStatus] = useState<FollowStatus>("none");
  const [publicCanFollowBack, setPublicCanFollowBack] = useState(false);
  const [publicIsPrivate, setPublicIsPrivate] = useState(false);
  const [profileContentRestricted, setProfileContentRestricted] = useState(false);
  const [publicPostsCount, setPublicPostsCount] = useState(0);
  const [mutualConnection, setMutualConnection] = useState<MutualConnectionInfo | null>(null);
  const [mutualsSheetOpen, setMutualsSheetOpen] = useState(false);
  const [incomingFollowId, setIncomingFollowId] = useState<number | null>(null);
  const [publicAvatarUrl, setPublicAvatarUrl] = useState<string | null | undefined>(publicAvatarFromRoute);
  const [publicCoverUrl, setPublicCoverUrl] = useState<string | null>(null);
  const [publicBio, setPublicBio] = useState("");
  const [followPublicBusy, setFollowPublicBusy] = useState(false);
  const [userPosts, setUserPosts] = useState<HomePost[]>([]);
  const [resharedPosts, setResharedPosts] = useState<HomePost[]>([]);
  const [savedPosts, setSavedPosts] = useState<HomePost[]>([]);
  const [taggedPosts, setTaggedPosts] = useState<HomePost[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsFetchSettled, setPostsFetchSettled] = useState(false);
  const [previewUriByPostId, setPreviewUriByPostId] = useState<Record<number, string>>({});
  const [resharedLoading, setResharedLoading] = useState(false);
  const [resharedFetchSettled, setResharedFetchSettled] = useState(false);
  const [savedLoading, setSavedLoading] = useState(false);
  const [savedFetchSettled, setSavedFetchSettled] = useState(false);
  const [taggedLoading, setTaggedLoading] = useState(false);
  const [taggedFetchSettled, setTaggedFetchSettled] = useState(false);
  const resharedLoadedRef = useRef(false);
  const savedLoadedRef = useRef(false);
  const taggedLoadedRef = useRef(false);
  const [followersCount, setFollowersCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [statsReady, setStatsReady] = useState(false);
  const [followersList, setFollowersList] = useState<
    Array<{ name: string; key?: string; avatarUrl?: string | null; viewerStatus: "none" | "pending" | "accepted"; canFollowBack: boolean }>
  >([]);
  const [followingList, setFollowingList] = useState<
    Array<{ name: string; key?: string; avatarUrl?: string | null; viewerStatus: "accepted"; canFollowBack: false }>
  >([]);
  const [activeListType, setActiveListType] = useState<"followers" | "following" | null>(null);
  const [followingActionMenuFor, setFollowingActionMenuFor] = useState<string | null>(null);
  const [followerRemoveConfirm, setFollowerRemoveConfirm] = useState<{ name: string; key?: string } | null>(null);
  const [removeFollowerBusy, setRemoveFollowerBusy] = useState(false);
  const [activeGalleryTab, setActiveGalleryTab] = useState<GalleryTab>(() => {
    const tab = route?.params?.initialTab;
    if (tab === "Bookmarks" || tab === "Reshared" || tab === "Tagged" || tab === "Reels" || tab === "Posts") return tab;
    return "Posts";
  });
  const [publicListLoading, setPublicListLoading] = useState(false);
  const [activeImagePost, setActiveImagePost] = useState<HomePost | null>(null);
  const [shareProfileOpen, setShareProfileOpen] = useState(false);
  const [shareBusyByUserId, setShareBusyByUserId] = useState<Record<number, boolean>>({});
  const [shareProfileSearch, setShareProfileSearch] = useState("");
  const [profileReelViewer, setProfileReelViewer] = useState<{ posts: HomePost[]; initialIndex: number } | null>(null);
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false);
  const [publicProfileMenuOpen, setPublicProfileMenuOpen] = useState(false);
  const [reportUserOpen, setReportUserOpen] = useState(false);
  const [blockedUsersList, setBlockedUsersList] = useState<BlockedUser[]>([]);
  const [blockActionBusy, setBlockActionBusy] = useState(false);
  const isMountedRef = useRef(true);
  const profileInitialTabRef = useRef<GalleryTab | undefined>(route?.params?.initialTab);

  const displayAvatarUrl = useMemo(
    () => stripLegacyCloudinaryUrl(isPublicProfileView ? publicAvatarUrl : user?.avatarUrl),
    [isPublicProfileView, publicAvatarUrl, user?.avatarUrl]
  );
  const displayCoverUrl = useMemo(
    () => stripLegacyCloudinaryUrl(isPublicProfileView ? publicCoverUrl : user?.coverUrl) || null,
    [isPublicProfileView, publicCoverUrl, user?.coverUrl]
  );
  const avatarPreviewSize = Math.min(320, Math.max(200, Math.min(width, windowHeight) * 0.68));

  const gridGap = 2;
  const gridTileSize = (width - gridGap * 2) / 3;
  const reelTileHeight = Math.round(gridTileSize * (16 / 9));
  const isReelTab =
    activeGalleryTab === "Reels" ||
    activeGalleryTab === "Reshared" ||
    activeGalleryTab === "Tagged" ||
    activeGalleryTab === "Bookmarks";

  const normalizeName = (v: string) =>
    String(v || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const normalizeKey = (v?: string) => String(v || "").trim().toLowerCase();
  const personUniqueId = (person: { name: string; key?: string }) => `${normalizeKey(person.key)}::${normalizeName(person.name)}`;
  const parsePersonUserId = (person: { key?: string }) => {
    const raw = String(person.key || "").trim();
    return /^\d+$/.test(raw) ? Number(raw) : null;
  };

  const loadUserPosts = useCallback(async () => {
    if (isPublicProfileView) {
      setPostsLoading(true);
      try {
        const profileUser = {
          id: publicUserId,
          fullName: publicUserName,
          username: publicUsername ?? undefined
        };
        let posts: HomePost[] = [];
        let restricted = false;

        if (publicUserId) {
          try {
            const data = await fetchUserHomePosts(token ?? undefined, publicUserId, publicUserName);
            posts = data.posts || [];
            restricted = Boolean(data.restricted);
            if (typeof data.postsCount === "number" && Number.isFinite(data.postsCount)) {
              setPublicPostsCount(data.postsCount);
            }
          } catch {
            // Dedicated endpoint may be unavailable on older backends; fall back below.
          }
        }

        // Private account + non-follower: never fall back to home feed (could leak content).
        if (!restricted && !posts.length) {
          try {
            const home = await fetchHomePosts(token ?? undefined);
            posts = (home.posts || []).filter((post) => postBelongsToProfileUser(post, profileUser));
          } catch {
            posts = [];
          }
        }

        if (!isMountedRef.current) return;
        setProfileContentRestricted(restricted);
        setUserPosts(restricted ? [] : posts);
        if (!restricted && posts.length > 0) {
          setPublicPostsCount((prev) => Math.max(prev, posts.length));
        }
      } catch {
        if (!isMountedRef.current) return;
        setUserPosts([]);
      } finally {
        setPostsLoading(false);
        setPostsFetchSettled(true);
      }
      return;
    }
    if (!token || !user?.id) {
      setUserPosts([]);
      setPostsLoading(false);
      setPostsFetchSettled(true);
      return;
    }
    setPostsLoading(true);
    try {
      let posts: HomePost[] = [];
      try {
        const data = await fetchMyHomePosts(token);
        posts = data.posts || [];
      } catch {
        posts = [];
      }
      if (!posts.length) {
        try {
          const home = await fetchHomePosts(token);
          posts = (home.posts || []).filter((post) => postBelongsToProfileUser(post, user));
        } catch {
          posts = [];
        }
      }
      if (!isMountedRef.current) return;
      setProfileContentRestricted(false);
      setUserPosts(posts);
      writeProfilePostsCache({ userId: Number(user.id), userPosts: posts, fetchedAt: Date.now() });
    } catch {
      if (!isMountedRef.current) return;
      setUserPosts([]);
    } finally {
      setPostsLoading(false);
      setPostsFetchSettled(true);
    }
  }, [isPublicProfileView, publicUserId, publicUserName, publicUsername, token, user?.email, user?.fullName, user?.id, user?.username]);

  const loadResharedPosts = useCallback(async () => {
    if (!token || !user?.id) {
      setResharedPosts([]);
      resharedLoadedRef.current = false;
      setResharedFetchSettled(true);
      return;
    }
    setResharedLoading(true);
    try {
      const data = await fetchResharedHomePosts(token);
      if (!isMountedRef.current) return;
      const posts = data.posts || [];
      setResharedPosts(posts);
      resharedLoadedRef.current = true;
      writeProfilePostsCache({ userId: Number(user.id), resharedPosts: posts, resharedLoaded: true, fetchedAt: Date.now() });
    } catch {
      if (!isMountedRef.current) return;
      setResharedPosts([]);
      resharedLoadedRef.current = false;
    } finally {
      setResharedLoading(false);
      setResharedFetchSettled(true);
    }
  }, [token, user?.id]);

  const loadSavedPosts = useCallback(async () => {
    if (!token || !user?.id) {
      setSavedPosts([]);
      savedLoadedRef.current = false;
      setSavedFetchSettled(true);
      return;
    }
    setSavedLoading(true);
    try {
      const data = await fetchSavedHomePosts(token);
      if (!isMountedRef.current) return;
      const posts = data.posts || [];
      setSavedPosts(posts);
      savedLoadedRef.current = true;
      writeProfilePostsCache({ userId: Number(user.id), savedPosts: posts, savedLoaded: true, fetchedAt: Date.now() });
    } catch {
      if (!isMountedRef.current) return;
      setSavedPosts([]);
      savedLoadedRef.current = false;
    } finally {
      setSavedLoading(false);
      setSavedFetchSettled(true);
    }
  }, [token, user?.id]);

  const loadTaggedPosts = useCallback(async () => {
    if (!token || !user?.id) {
      setTaggedPosts([]);
      taggedLoadedRef.current = false;
      setTaggedFetchSettled(true);
      return;
    }
    setTaggedLoading(true);
    try {
      const data = await fetchTaggedHomePosts(token);
      if (!isMountedRef.current) return;
      const posts = data.posts || [];
      setTaggedPosts(posts);
      taggedLoadedRef.current = true;
      writeProfilePostsCache({ userId: Number(user.id), taggedPosts: posts, taggedLoaded: true, fetchedAt: Date.now() });
    } catch {
      if (!isMountedRef.current) return;
      setTaggedPosts([]);
      taggedLoadedRef.current = false;
    } finally {
      setTaggedLoading(false);
      setTaggedFetchSettled(true);
    }
  }, [token, user?.id]);

  const hydrateProfilePostsFromCache = useCallback(() => {
    if (!user?.id) return false;
    const cached = readProfilePostsCache(Number(user.id));
    if (!cached) return false;
    setUserPosts(cached.userPosts);
    if (cached.resharedLoaded) {
      setResharedPosts(cached.resharedPosts);
      resharedLoadedRef.current = true;
    }
    if (cached.savedLoaded) {
      setSavedPosts(cached.savedPosts);
      savedLoadedRef.current = true;
    }
    if (cached.taggedLoaded) {
      setTaggedPosts(cached.taggedPosts);
      taggedLoadedRef.current = true;
    }
    return true;
  }, [user?.id]);

  useFocusEffect(
    useCallback(() => {
      if (isPublicProfileView) {
        profileInitialTabRef.current = undefined;
        setActiveGalleryTab("Posts");
        return;
      }
      const tab = route?.params?.initialTab;
      if (tab === "Bookmarks" || tab === "Reshared" || tab === "Tagged" || tab === "Reels" || tab === "Posts") {
        profileInitialTabRef.current = tab;
        setActiveGalleryTab(tab);
      } else {
        profileInitialTabRef.current = undefined;
        setActiveGalleryTab(pickDefaultGalleryTab([]));
      }
    }, [isPublicProfileView, route?.params?.initialTab])
  );

  const loadUserPostsRef = useRef(loadUserPosts);
  loadUserPostsRef.current = loadUserPosts;
  const loadResharedPostsRef = useRef(loadResharedPosts);
  loadResharedPostsRef.current = loadResharedPosts;
  const loadSavedPostsRef = useRef(loadSavedPosts);
  loadSavedPostsRef.current = loadSavedPosts;
  const loadTaggedPostsRef = useRef(loadTaggedPosts);
  loadTaggedPostsRef.current = loadTaggedPosts;

  useFocusEffect(
    useCallback(() => {
      if (isPublicProfileView) {
        void loadUserPostsRef.current();
        return;
      }
      if (!user?.id) return;
      void refreshUser().catch(() => {});
      const hadCache = hydrateProfilePostsFromCache();
      if (hadCache) setPostsFetchSettled(true);
      void loadUserPostsRef.current();
      if (resharedLoadedRef.current) void loadResharedPostsRef.current();
      if (savedLoadedRef.current) void loadSavedPostsRef.current();
      if (taggedLoadedRef.current) void loadTaggedPostsRef.current();
      if (!hadCache && !resharedLoadedRef.current && !savedLoadedRef.current && !taggedLoadedRef.current) {
        void loadResharedPostsRef.current();
      }
    }, [hydrateProfilePostsFromCache, isPublicProfileView, refreshUser, user?.id])
  );

  useEffect(() => {
    if (activeGalleryTab === "Reshared" && token && !resharedLoadedRef.current) {
      void loadResharedPosts();
    }
    if (activeGalleryTab === "Bookmarks" && token && !savedLoadedRef.current) {
      void loadSavedPosts();
    }
    if (activeGalleryTab === "Tagged" && token && !taggedLoadedRef.current) {
      void loadTaggedPosts();
    }
  }, [activeGalleryTab, loadResharedPosts, loadSavedPosts, loadTaggedPosts, token]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setPostsFetchSettled(false);
    setResharedFetchSettled(false);
    setSavedFetchSettled(false);
    setTaggedFetchSettled(false);
    resharedLoadedRef.current = false;
    savedLoadedRef.current = false;
    taggedLoadedRef.current = false;
    clearProfilePostsCache();
  }, [user?.id, publicUserId, isPublicProfileView]);

  const refreshMergedFollowStats = useCallback(async () => {
    if (!user?.fullName) {
      setFollowersCount(0);
      setFollowingCount(0);
      setFollowersList([]);
      setFollowingList([]);
      return;
    }

    if (token && user?.id) {
      try {
        const [stats, network] = await Promise.all([fetchProfileStats(token, user.id), fetchSocialNetwork(token, user.id)]);
        const localCounts = await getLocalFollowCountsByIdentity({
          name: user.fullName,
          key: user.email || String(user.id)
        });
        const localNetwork = await getLocalFollowNetworkByIdentity({
          name: user.fullName,
          key: user.email || String(user.id)
        });
        if (!isMountedRef.current) return;
        const mergedFollowers = [...(network.followers || []), ...(localNetwork.followers || [])];
        const mergedFollowing = [...(network.following || []), ...(localNetwork.following || [])];
        const followersDedup = new Map<
          string,
          { name: string; key?: string; avatarUrl?: string | null; viewerStatus: "none" | "pending" | "accepted"; canFollowBack: boolean }
        >();
        const followingDedup = new Map<
          string,
          { name: string; key?: string; avatarUrl?: string | null; viewerStatus: "accepted"; canFollowBack: false }
        >();
        for (const person of mergedFollowers) {
          const id = personUniqueId(person);
          if (!followersDedup.has(id)) followersDedup.set(id, person);
        }
        for (const person of mergedFollowing) {
          const id = personUniqueId(person);
          if (!followingDedup.has(id)) followingDedup.set(id, person);
        }
        setFollowersCount(Math.max(Number(stats.followersCount || 0), followersDedup.size));
        setFollowingCount(Math.max(Number(stats.followingCount || 0), followingDedup.size));
        setFollowersList(Array.from(followersDedup.values()));
        setFollowingList(Array.from(followingDedup.values()));
        setStatsReady(true);
      } catch {
        if (!isMountedRef.current) return;
        const localCounts = await getLocalFollowCountsByIdentity({
          name: user.fullName,
          key: user.email || String(user.id)
        });
        const localNetwork = await getLocalFollowNetworkByIdentity({
          name: user.fullName,
          key: user.email || String(user.id)
        });
        if (!isMountedRef.current) return;
        setFollowersCount(Number(localCounts.followersCount || 0));
        setFollowingCount(Number(localCounts.followingCount || 0));
        setFollowersList(localNetwork.followers);
        setFollowingList(localNetwork.following);
        setStatsReady(true);
      }
    }
  }, [token, user?.id, user?.fullName, user?.email]);

  useEffect(() => {
    if (isPublicProfileView) return;
    void refreshMergedFollowStats();
  }, [isPublicProfileView, refreshMergedFollowStats]);

  useFocusEffect(
    useCallback(() => {
      if (isPublicProfileView) return;
      void refreshMergedFollowStats();
    }, [isPublicProfileView, refreshMergedFollowStats])
  );

  useEffect(() => {
    if (!token) return;
    const targetId = isPublicProfileView ? Number(publicUserId) : Number(user?.id);
    if (!Number.isFinite(targetId) || targetId <= 0) return;
    // Don't surface private-account stories to non-followers on profile.
    if (isPublicProfileView && profileContentRestricted) {
      publishActiveStories([]);
      return;
    }
    let cancelled = false;
    void fetchHomeStoriesForUser(token, targetId)
      .then((data) => {
        if (cancelled) return;
        publishActiveStories(data.stories || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isPublicProfileView, profileContentRestricted, publicUserId, token, user?.id]);

  const loadPublicProfileStats = useCallback(async () => {
    if (!isPublicProfileView || !token || !publicUserId) {
      if (isPublicProfileView) {
        setFollowersCount(0);
        setFollowingCount(0);
        setStatsReady(false);
      }
      return;
    }
    try {
      const stats = await fetchProfileStats(token, publicUserId);
      setFollowersCount(Number(stats.followersCount || 0));
      setFollowingCount(Number(stats.followingCount || 0));
      setPublicPostsCount(Number(stats.postsCount || 0));
      setStatsReady(true);
      // Prefer explicit API count; never fall back to empty gallery length for public profiles.
      const isPrivate = Boolean(stats.isPrivate);
      const viewerStatusRaw = stats.viewerStatus === "self" ? "accepted" : stats.viewerStatus || "none";
      const reverseStatusRaw = stats.reverseStatus === "self" ? "accepted" : stats.reverseStatus || "none";
      const viewerStatus = viewerStatusRaw === "declined" ? "none" : viewerStatusRaw;
      const reverseStatus = reverseStatusRaw === "declined" ? "none" : reverseStatusRaw;
      const canSeeContent = !isPrivate || viewerStatus === "accepted" || stats.viewerStatus === "self";
      setPublicIsPrivate(isPrivate);
      setProfileContentRestricted(isPrivate && !canSeeContent);
      if (canSeeContent) {
        setFollowersList(
          (stats.followers || []).map((person) => ({
            name: person.name,
            key: person.key,
            avatarUrl: person.avatarUrl,
            viewerStatus: "none" as const,
            canFollowBack: false
          }))
        );
        setFollowingList(
          (stats.following || []).map((person) => ({
            name: person.name,
            key: person.key,
            avatarUrl: person.avatarUrl,
            viewerStatus: "accepted" as const,
            canFollowBack: false as const
          }))
        );
      } else {
        setFollowersList([]);
        setFollowingList([]);
      }
      setPublicFollowStatus(viewerStatus);
      setPublicReverseStatus(reverseStatus);
      setPublicCanFollowBack(!!stats.canFollowBack);
      const incomingId = Number(stats.incomingFollowId);
      setIncomingFollowId(
        reverseStatus === "pending" && Number.isFinite(incomingId) && incomingId > 0 ? incomingId : null
      );
      setPublicFullName(
        resolvePersonDisplayName({
          fullName: stats.fullName,
          fallback: looksLikePhoneNumber(publicUserName) ? null : publicUserName
        })
      );
      setPublicUsername(
        isChosenUsername(stats.username) ? String(stats.username) : null
      );
      setPublicBio(String(stats.bio || "").trim());
      const fromApi =
        stats.avatarUrl != null && String(stats.avatarUrl).trim().length > 0 ? String(stats.avatarUrl).trim() : null;
      const fromRoute =
        publicAvatarFromRoute != null && String(publicAvatarFromRoute).trim().length > 0
          ? String(publicAvatarFromRoute).trim()
          : null;
      setPublicAvatarUrl(fromApi ?? fromRoute);
      setPublicCoverUrl(String(stats.coverUrl || "").trim() || null);
    } catch {
      setFollowersCount(0);
      setFollowingCount(0);
    }
  }, [isPublicProfileView, publicAvatarFromRoute, publicUserId, token]);

  useEffect(() => {
    void loadPublicProfileStats();
  }, [loadPublicProfileStats]);

  useEffect(() => {
    if (!isPublicProfileView || !token || !publicUserId) {
      setMutualConnection(null);
      return;
    }
    let cancelled = false;
    void fetchMutualConnections(token, [publicUserId])
      .then((res) => {
        if (cancelled) return;
        const map = res.connections || {};
        setMutualConnection(
          map[publicUserId] || (map as Record<string, MutualConnectionInfo>)[String(publicUserId)] || null
        );
      })
      .catch(() => {
        if (!cancelled) setMutualConnection(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isPublicProfileView, publicUserId, token]);

  useFocusEffect(
    useCallback(() => {
      if (!isPublicProfileView) return;
      void loadPublicProfileStats();
    }, [isPublicProfileView, loadPublicProfileStats])
  );

  const visiblePosts = useMemo(() => {
    const withoutEmptyLives = (list: HomePost[]) =>
      list.filter((p) => !(isLivePost(p) && !livePostHasReplayMedia(p)));
    if (activeGalleryTab === "Posts") return withoutEmptyLives(userPosts);
    if (activeGalleryTab === "Reels") return withoutEmptyLives(userPosts.filter((p) => isReelPost(p)));
    if (activeGalleryTab === "Reshared") return withoutEmptyLives(resharedPosts.filter((p) => isReelPost(p)));
    if (activeGalleryTab === "Bookmarks") return withoutEmptyLives(savedPosts.filter((p) => isReelPost(p)));
    if (activeGalleryTab === "Tagged") return withoutEmptyLives(taggedPosts.filter((p) => isReelPost(p)));
    return withoutEmptyLives(userPosts);
  }, [activeGalleryTab, resharedPosts, savedPosts, taggedPosts, userPosts]);

  const { playingPostId: profilePlayingPostId, markVideoFailed: markProfileVideoFailed } = useReelGridAutoplay(
    visiblePosts,
    { enabled: !profileReelViewer && (activeGalleryTab === "Posts" || activeGalleryTab === "Reels") }
  );

  const handleGalleryTabPress = useCallback(
    (tabKey: GalleryTab) => {
      setActiveGalleryTab(tabKey);
      if (tabKey === "Posts" || tabKey === "Reels") {
        void loadUserPosts();
        return;
      }
      if (tabKey === "Reshared") {
        void loadResharedPosts();
        return;
      }
      if (tabKey === "Bookmarks") {
        void loadSavedPosts();
        return;
      }
      if (tabKey === "Tagged") {
        void loadTaggedPosts();
      }
    },
    [loadResharedPosts, loadSavedPosts, loadTaggedPosts, loadUserPosts]
  );

  const galleryLoading = useMemo(() => {
    if (activeGalleryTab === "Reshared") return !resharedFetchSettled;
    if (activeGalleryTab === "Bookmarks") return !savedFetchSettled;
    if (activeGalleryTab === "Tagged") return !taggedFetchSettled;
    return !postsFetchSettled;
  }, [
    activeGalleryTab,
    postsFetchSettled,
    resharedFetchSettled,
    savedFetchSettled,
    taggedFetchSettled
  ]);

  const previewHydrationKey = useMemo(
    () =>
      visiblePosts
        .filter((post) => post.videoUrl && !reelGridStillUri(post))
        .map((post) => post.id)
        .join(","),
    [visiblePosts]
  );

  useEffect(() => {
    let cancelled = false;
    // Hydrate every visible reel missing a cover (Posts / Reels / Reshares / etc.).
    // Previously capped at 36, so deeper grid tiles stayed blank forever.
    const postsNeedingPreview = visiblePosts.filter(
      (post) => post.videoUrl && !reelGridStillUri(post)
    );
    if (!postsNeedingPreview.length) return;
    void hydrateReelPreviews(
      postsNeedingPreview,
      (postId, uri) => {
        if (cancelled) return;
        setPreviewUriByPostId((prev) => (prev[postId] === uri ? prev : { ...prev, [postId]: uri }));
      },
      { maxConcurrent: 2, isCancelled: () => cancelled }
    );
    return () => {
      cancelled = true;
    };
  }, [previewHydrationKey, visiblePosts]);

  useEffect(() => {
    return subscribePostDeleted((postId) => {
      const id = Number(postId);
      if (!Number.isFinite(id) || id <= 0) return;
      const drop = (prev: HomePost[]) => prev.filter((p) => Number(p.id) !== id);
      setUserPosts((prev) => {
        const next = drop(prev);
        if (user?.id) {
          writeProfilePostsCache({ userId: Number(user.id), userPosts: next, fetchedAt: Date.now() });
        }
        return next;
      });
      setResharedPosts((prev) => {
        const next = drop(prev);
        if (user?.id) {
          writeProfilePostsCache({ userId: Number(user.id), resharedPosts: next, fetchedAt: Date.now() });
        }
        return next;
      });
      setSavedPosts((prev) => {
        const next = drop(prev);
        if (user?.id) {
          writeProfilePostsCache({ userId: Number(user.id), savedPosts: next, fetchedAt: Date.now() });
        }
        return next;
      });
      setTaggedPosts((prev) => {
        const next = drop(prev);
        if (user?.id) {
          writeProfilePostsCache({ userId: Number(user.id), taggedPosts: next, fetchedAt: Date.now() });
        }
        return next;
      });
      setProfileReelViewer((v) => {
        if (!v) return v;
        const nextPosts = v.posts.filter((p) => Number(p.id) !== id);
        if (!nextPosts.length) return null;
        return {
          posts: nextPosts,
          initialIndex: Math.min(v.initialIndex, nextPosts.length - 1)
        };
      });
    });
  }, [user?.id]);

  const canDeleteFromProfileGallery =
    !isPublicProfileView && (activeGalleryTab === "Posts" || activeGalleryTab === "Reels");

  const galleryTabs = useMemo(
    (): GalleryTab[] => (isPublicProfileView ? ["Posts", "Reels"] : ["Posts", "Reels", "Reshared", "Tagged"]),
    [isPublicProfileView]
  );

  const openProfilePostsViewer = useCallback(
    (post: HomePost) => {
      const reelPosts = visiblePosts.filter((p) => isReelPost(p));
      if (isReelPost(post) && reelPosts.length > 0) {
        const reelIndex = reelPosts.findIndex((p) => p.id === post.id);
        setProfileReelViewer({ posts: reelPosts, initialIndex: reelIndex >= 0 ? reelIndex : 0 });
        return;
      }
      const ix = visiblePosts.findIndex((p) => p.id === post.id);
      setProfileReelViewer({ posts: visiblePosts, initialIndex: ix >= 0 ? ix : 0 });
    },
    [visiblePosts]
  );

  const handleProfileReelPostsChange = useCallback(
    (nextPosts: HomePost[]) => {
      if (activeGalleryTab === "Posts" || activeGalleryTab === "Reels") {
        setUserPosts(nextPosts);
      } else if (activeGalleryTab === "Reshared") {
        setResharedPosts(nextPosts);
      } else if (activeGalleryTab === "Bookmarks") {
        setSavedPosts(nextPosts);
      } else if (activeGalleryTab === "Tagged") {
        setTaggedPosts(nextPosts);
      }
      setProfileReelViewer((v) => {
        if (!v) return v;
        if (!nextPosts.length) return null;
        const nextIndex = Math.min(v.initialIndex, nextPosts.length - 1);
        return { posts: nextPosts, initialIndex: nextIndex };
      });
    },
    [activeGalleryTab]
  );

  const confirmDeleteProfilePost = useCallback(
    (post: HomePost) => {
      if (!canDeleteFromProfileGallery) return;
      if (!token) {
        Alert.alert(t("loginRequired"), t("loginRequiredDelete"));
        return;
      }

      const runDelete = async () => {
        try {
          await deleteHomePost(token, post.id);
          setUserPosts((prev) => {
            const next = prev.filter((p) => p.id !== post.id);
            if (user?.id) {
              writeProfilePostsCache({ userId: Number(user.id), userPosts: next, fetchedAt: Date.now() });
            }
            return next;
          });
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
    [canDeleteFromProfileGallery, t, token, user?.id]
  );

  const renderProfileGridItem = useCallback(
    ({ item: post, index }: { item: HomePost; index: number }) => {
      const tileHeight = isReelTab ? reelTileHeight : gridTileSize;
      if (post.videoUrl) {
        return (
          <ReelGridTile
            post={post}
            width={gridTileSize}
            height={tileHeight}
            backgroundColor={profileTileBackground(index)}
            previewUri={previewUriByPostId[post.id]}
            isPlaying={profilePlayingPostId === post.id}
            suspendVideo={!!profileReelViewer}
            onPress={() => openProfilePostsViewer(post)}
            onLongPress={canDeleteFromProfileGallery ? () => confirmDeleteProfilePost(post) : undefined}
            onVideoError={markProfileVideoFailed}
          />
        );
      }
      const galleryFirst = post.imageUrls && post.imageUrls.length > 0 ? post.imageUrls[0] : null;
      const tileStyle = [
        styles.gridTile,
        { width: gridTileSize, height: tileHeight, backgroundColor: profileTileBackground(index) }
      ];
      const cover = post.imageUrl || galleryFirst || null;
      const canOpen = !!cover;
      return (
        <Pressable
          key={post.id}
          style={tileStyle}
          onPress={() => (canOpen ? openProfilePostsViewer(post) : undefined)}
          onLongPress={canDeleteFromProfileGallery && canOpen ? () => confirmDeleteProfilePost(post) : undefined}
        >
          {cover ? (
            <Image source={{ uri: cover }} style={styles.gridImage} resizeMode="cover" />
          ) : (
            <View style={[styles.gridPlaceholder, { flex: 1, backgroundColor: profileTileBackground(index) }]} />
          )}
          {post.imageUrls && post.imageUrls.length > 1 ? (
            <View style={styles.gridGalleryBadge} pointerEvents="none">
              <Ionicons name="copy" size={12} color={TEXT} />
            </View>
          ) : null}
        </Pressable>
      );
    },
    [
      canDeleteFromProfileGallery,
      confirmDeleteProfilePost,
      gridTileSize,
      isReelTab,
      openProfilePostsViewer,
      previewUriByPostId,
      profilePlayingPostId,
      profileReelViewer,
      markProfileVideoFailed,
      reelTileHeight
    ]
  );

  const openFollowList = useCallback(
    async (type: "followers" | "following") => {
      if (isPublicProfileView && profileContentRestricted) {
        Alert.alert(
          "This account is private",
          "Follow this account to see their followers and following."
        );
        return;
      }
      setActiveListType(type);
      if (!isPublicProfileView || !token || !publicUserId) return;
      if ((type === "followers" ? followersList : followingList).length > 0) return;
      setPublicListLoading(true);
      try {
        const lists = await fetchPublicSocialLists(token, publicUserId);
        if ((lists as { restricted?: boolean }).restricted) {
          setFollowersList([]);
          setFollowingList([]);
          Alert.alert(
            "This account is private",
            "Follow this account to see their followers and following."
          );
          return;
        }
        setFollowersList(
          (lists.followers || []).map((person) => ({
            ...person,
            viewerStatus: "none" as const,
            canFollowBack: false
          }))
        );
        setFollowingList(
          (lists.following || []).map((person) => ({
            ...person,
            viewerStatus: "accepted" as const,
            canFollowBack: false as const
          }))
        );
      } catch {
        /* keep lists from profile-stats if fetch fails */
      } finally {
        setPublicListLoading(false);
      }
    },
    [followersList, followingList, isPublicProfileView, profileContentRestricted, publicUserId, token]
  );

  const mutualFollowLabel = useMemo(
    () => formatMutualConnectionLabel(mutualConnection || undefined, t),
    [mutualConnection, t]
  );

  const mutualPeople = useMemo(() => {
    const seen = new Set<number>();
    const list: Array<{ userId: number; fullName: string; avatarUrl?: string }> = [];
    for (const p of mutualConnection?.mutual || []) {
      const uid = Number(p.userId);
      if (!Number.isFinite(uid) || uid <= 0 || seen.has(uid)) continue;
      seen.add(uid);
      list.push({
        userId: uid,
        fullName: String(p.fullName || "").trim() || "User",
        avatarUrl: stripLegacyCloudinaryUrl(p.avatarUrl) || undefined
      });
    }
    return list;
  }, [mutualConnection]);

  /** Prefer loaded people so "N others" always matches the sheet (never inflate past the list). */
  const mutualTotalCount = mutualPeople.length;
  const mutualOthersCount = Math.max(0, mutualTotalCount - 1);

  const openMutualProfile = useCallback(
    (person: { userId: number; fullName: string; avatarUrl?: string }) => {
      const uid = Number(person.userId);
      if (!Number.isFinite(uid) || uid <= 0) return;
      setMutualsSheetOpen(false);
      if (uid === Number(user?.id)) {
        navigateToMyProfile();
        return;
      }
      navigateToPublicProfile({
        userId: uid,
        userName: person.fullName || "User",
        avatarUrl: person.avatarUrl || undefined
      });
    },
    [user?.id]
  );

  const openMutualsSheet = useCallback(() => {
    if (!mutualPeople.length) return;
    setMutualsSheetOpen(true);
  }, [mutualPeople.length]);

  const profileSubject = useMemo(() => {
    if (isPublicProfileView) {
      const displayName = resolvePersonDisplayName({
        fullName: publicFullName,
        fallback: looksLikePhoneNumber(publicUserName) ? null : publicUserName
      });
      return {
        id: publicUserId,
        fullName: displayName,
        username: isChosenUsername(publicUsername) ? publicUsername : null,
        avatarUrl: publicAvatarUrl,
        bio: publicBio
      };
    }
    if (!user) return null;
    return {
      id: user.id,
      fullName: resolvePersonDisplayName({ fullName: user.fullName, phone: user.phone, email: user.email }),
      username: isChosenUsername(user.username, { phone: user.phone, email: user.email }) ? user.username : null,
      avatarUrl: user.avatarUrl,
      bio: user.bio
    };
  }, [
    isPublicProfileView,
    publicAvatarUrl,
    publicBio,
    publicFullName,
    publicUserId,
    publicUserName,
    publicUsername,
    user
  ]);

  const profileModel = useMemo(() => {
    if (!profileSubject) return null;
    const profileHandle = formatProfileHandle(profileSubject.username, {
      phone: isPublicProfileView ? undefined : user?.phone,
      email: isPublicProfileView ? undefined : user?.email
    });
    const handle = profileHandle || safeHandle(profileSubject.fullName || "user");
    const initials = String(profileSubject.fullName || "U")
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("");
    return {
      posts: isPublicProfileView ? publicPostsCount : userPosts.length,
      followers: followersCount,
      following: followingCount,
      handle,
      profileHandle,
      initials: initials || "U"
    };
  }, [
    followersCount,
    followingCount,
    isPublicProfileView,
    profileSubject,
    publicPostsCount,
    user?.email,
    user?.phone,
    userPosts.length
  ]);

  const isInstructor = Boolean(user && (user.role === "instructor" || user.role === "admin"));

  const handleLogout = async () => {
    await signOut();
    navigation.reset({ index: 0, routes: [{ name: "InitialSetup" }] });
  };

  const profileShareRecipients = useMemo(() => {
    const map = new Map<number, { id: number; name: string; avatarUrl?: string | null }>();
    // Share sheet should only show users the viewer is following.
    for (const p of followingList) {
      const id = p.key && /^\d+$/.test(String(p.key)) ? Number(p.key) : null;
      if (!id || map.has(id)) continue;
      map.set(id, { id, name: p.name, avatarUrl: p.avatarUrl });
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [followingList]);

  const filteredProfileShareRecipients = useMemo(() => {
    const q = String(shareProfileSearch || "").trim().toLowerCase();
    if (!q) return profileShareRecipients;
    return profileShareRecipients.filter((r) => String(r.name || "").toLowerCase().includes(q));
  }, [profileShareRecipients, shareProfileSearch]);

  const profileChatMessage = useCallback(() => {
    if (!user) return "";
    const handle = profileModel?.handle || safeHandle(user.fullName || user.username || "user");
    return `[Cropvibe Profile]\n${JSON.stringify({
      userId: Number(user.id) || undefined,
      userName: user.fullName || "User",
      handle,
      bio: user.bio || "",
      avatarUrl: user.avatarUrl || null
    })}`;
  }, [profileModel?.handle, user]);

  const profileShareLink = useMemo(() => {
    if (!user) return "";
    const uid = Number(user.id);
    if (Number.isFinite(uid) && uid > 0) return `${getWebAppOrigin()}/profile/${uid}`;
    return `${getWebAppOrigin()}/profile/${encodeURIComponent(profileModel?.handle || safeHandle(user.fullName || user.username || "user"))}`;
  }, [profileModel?.handle, user]);

  const onShareProfileSystem = useCallback(async () => {
    if (!user) return;
    const shareHandle = profileModel?.handle || safeHandle(user.fullName || user.username || "user");
    const text = [`${user.fullName}'s profile on Cropvibe`, shareHandle, profileShareLink].filter(Boolean).join("\n");
    try {
      await Share.share({ title: `${user.fullName} - Agrovibes Profile`, message: text });
    } catch {
      // ignore
    }
  }, [profileModel?.handle, profileShareLink, user]);

  const onCopyProfileLink = useCallback(async () => {
    if (!profileShareLink) return;
    await Clipboard.setStringAsync(profileShareLink);
    Alert.alert(t("copied"), t("profileLinkCopied"));
  }, [profileShareLink]);

  const onShareProfileToWhatsApp = useCallback(async () => {
    if (!profileShareLink) return;
    const text = encodeURIComponent(`Check out this profile on Cropvibe\n${profileShareLink}`);
    const appUrl = `whatsapp://send?text=${text}`;
    const webUrl = `https://wa.me/?text=${text}`;
    try {
      const supported = await Linking.canOpenURL(appUrl);
      await Linking.openURL(supported ? appUrl : webUrl);
    } catch {
      await onShareProfileSystem();
    }
  }, [onShareProfileSystem, profileShareLink]);

  const handleSendProfileToRecipient = useCallback(async (recipient: { id: number; name: string }) => {
    if (!token || !user) return;
    setShareBusyByUserId((prev) => ({ ...prev, [recipient.id]: true }));
    try {
      await sendDirectMessage(token, recipient.id, profileChatMessage());
      Alert.alert(t("shared"), t("profileSharedTo", { name: recipient.name }));
      setShareProfileOpen(false);
    } catch {
      Alert.alert(t("shareFailed"), t("shareFailedProfile"));
    } finally {
      setShareBusyByUserId((prev) => ({ ...prev, [recipient.id]: false }));
    }
  }, [profileChatMessage, token, user]);

  const handleShareProfile = useCallback(async () => {
    if (!user) return;
    if (!profileShareRecipients.length) {
      Alert.alert(t("noRecipients"), t("shareProfileNoRecipients"));
      return;
    }
    setShareProfileSearch("");
    setShareProfileOpen(true);
  }, [profileShareRecipients.length, user]);

  const followBackFromFollowersList = async (person: { name: string; key?: string }) => {
    if (!user?.fullName) return;
    const targetId = person.key && /^\d+$/.test(String(person.key)) ? Number(person.key) : null;
    if (token && targetId && user?.id) {
      try {
        await sendFollowRequest(token, targetId);
        await refreshMergedFollowStats();
        return;
      } catch {
        /* fall back to local */
      }
    }
    await sendLocalFollowRequestByIdentity(
      { name: user.fullName, key: user.email || String(user.id || "") },
      { name: person.name, key: person.key }
    );
    await refreshMergedFollowStats();
  };

  const unfollowFromFollowingList = async (person: { name: string; key?: string }) => {
    if (!user?.fullName) return;
    const targetId = person.key && /^\d+$/.test(String(person.key)) ? Number(person.key) : null;
    if (token && targetId && user?.id) {
      try {
        await unfollowUser(token, targetId);
        await refreshMergedFollowStats();
        return;
      } catch {
        /* fall back to local */
      }
    }
    await removeLocalFollowByIdentity(
      { name: user.fullName, key: user.email || String(user.id || "") },
      { name: person.name, key: person.key }
    );
    await refreshMergedFollowStats();
  };

  const removeFollowerFromList = async (person: { name: string; key?: string }) => {
    if (!user?.fullName) return;
    const targetId = parsePersonUserId(person);
    if (token && targetId && user?.id) {
      try {
        await removeFollower(token, targetId);
        await refreshMergedFollowStats();
        return;
      } catch {
        /* fall back to local */
      }
    }
    await removeLocalFollowByIdentity(
      { name: person.name, key: person.key },
      { name: user.fullName, key: user.email || String(user.id || "") }
    );
    await refreshMergedFollowStats();
  };

  const confirmRemoveFollower = (person: { name: string; key?: string }) => {
    setFollowerRemoveConfirm({ name: person.name, key: person.key });
  };

  const dismissRemoveFollowerConfirm = () => {
    if (removeFollowerBusy) return;
    setFollowerRemoveConfirm(null);
  };

  const executeRemoveFollower = async () => {
    if (!followerRemoveConfirm || removeFollowerBusy) return;
    setRemoveFollowerBusy(true);
    try {
      await removeFollowerFromList(followerRemoveConfirm);
      setFollowerRemoveConfirm(null);
    } finally {
      setRemoveFollowerBusy(false);
    }
  };

  const openPersonChat = (person: { name: string; key?: string; avatarUrl?: string | null }) => {
    const peerUserId = parsePersonUserId(person);
    if (!peerUserId) {
      Alert.alert(t("unavailable"), t("chatUnavailable"));
      return;
    }
    navigation.navigate("DirectChat", {
      peerUserId,
      peerName: person.name,
      peerKey: person.key || String(peerUserId),
      peerAvatarUrl: person.avatarUrl
    });
    setActiveListType(null);
  };

  const toggleFollowingActions = (person: { name: string; key?: string }) => {
    const rowId = personUniqueId(person);
    setFollowingActionMenuFor((prev) => (prev === rowId ? null : rowId));
  };

  const profileHeaderName = isPublicProfileView
    ? resolvePersonDisplayName({
        fullName: publicFullName,
        fallback: looksLikePhoneNumber(publicUserName) ? null : publicUserName
      })
    : resolvePersonDisplayName({
        fullName: user?.fullName,
        phone: user?.phone,
        email: user?.email
      });

  const profileHeaderHandle = isPublicProfileView
    ? formatProfileHandle(publicUsername)
    : formatProfileHandle(user?.username, { phone: user?.phone, email: user?.email });

  const publicFollowLabel = useMemo(() => {
    // They sent you a follow request — Accept is more important than Following/Follow.
    if (publicReverseStatus === "pending" && incomingFollowId) return t("accept") || "Accept";
    if (publicFollowStatus === "accepted") return t("following");
    if (publicFollowStatus === "pending") return t("requested");
    if (publicCanFollowBack) return t("followBackCapital");
    return followPublicBusy ? t("followBusy") : t("follow");
  }, [followPublicBusy, incomingFollowId, publicCanFollowBack, publicFollowStatus, publicReverseStatus, t]);

  const publicFollowIsPrimaryCta =
    publicFollowStatus !== "accepted" &&
    publicFollowStatus !== "pending" &&
    !(publicReverseStatus === "pending" && incomingFollowId);

  const publicFollowDisabled =
    followPublicBusy || (publicFollowStatus === "pending" && !(publicReverseStatus === "pending" && incomingFollowId));

  const isPublicUserBlocked = useMemo(
    () => (publicUserId ? isUserBlocked(publicUserId, blockedUsersList) : false),
    [blockedUsersList, publicUserId]
  );

  const reloadBlockedUsersForProfile = useCallback(async () => {
    if (!token) {
      setBlockedUsersList([]);
      return;
    }
    const users = await loadBlockedUsers(token, user?.id);
    if (isMountedRef.current) setBlockedUsersList(users);
  }, [token, user?.id]);

  useEffect(() => {
    void reloadBlockedUsersForProfile();
  }, [reloadBlockedUsersForProfile]);

  useEffect(() => {
    const unsubscribe = subscribeBlockedUsersChanged(() => {
      void reloadBlockedUsersForProfile();
    });
    return unsubscribe;
  }, [reloadBlockedUsersForProfile]);

  const onBlockPublicUser = useCallback(async () => {
    if (!token || !publicUserId || blockActionBusy) return;
    const name = profileHeaderName || "this account";
    setBlockActionBusy(true);
    try {
      await blockUser(token, publicUserId);
      await rememberBlockedUser(
        {
          userId: publicUserId,
          fullName: name,
          username: profileSubject?.username ?? null,
          avatarUrl: profileSubject?.avatarUrl ?? null
        },
        user?.id
      );
      void clearHomeFeedCache(user?.id);
      setPublicProfileMenuOpen(false);
      if (Platform.OS === "web" && typeof window !== "undefined") {
        window.alert(`${name} has been blocked.`);
      } else {
        Alert.alert("Blocked", `${name} has been blocked.`);
      }
      navigation.goBack();
    } catch {
      if (Platform.OS === "web" && typeof window !== "undefined") {
        window.alert("Could not block this account. Try again.");
      } else {
        Alert.alert("Error", "Could not block this account. Try again.");
      }
    } finally {
      setBlockActionBusy(false);
    }
  }, [blockActionBusy, navigation, profileHeaderName, profileSubject?.avatarUrl, profileSubject?.username, publicUserId, token, user?.id]);

  const onUnblockPublicUser = useCallback(async () => {
    if (!token || !publicUserId || blockActionBusy) return;
    const name = profileHeaderName || "this account";
    setBlockActionBusy(true);
    try {
      await unblockUser(token, publicUserId);
      await forgetBlockedUser(publicUserId, user?.id);
      setPublicProfileMenuOpen(false);
      await reloadBlockedUsersForProfile();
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
    } finally {
      setBlockActionBusy(false);
    }
  }, [blockActionBusy, profileHeaderName, publicUserId, reloadBlockedUsersForProfile, token, user?.id]);

  const followPublicUser = async () => {
    if (!user?.fullName || publicFollowDisabled || publicFollowStatus === "accepted") return;
    setFollowPublicBusy(true);
    try {
      if (token && publicUserId) {
        const data = await sendFollowRequest(token, publicUserId);
        const nextStatus = data.follow?.status === "accepted" ? "accepted" : "pending";
        setPublicFollowStatus(nextStatus);
        if (nextStatus === "accepted") {
          setFollowersCount((v) => v + 1);
          setProfileContentRestricted(false);
          void loadUserPosts();
        } else if (publicIsPrivate) {
          setProfileContentRestricted(true);
          setUserPosts([]);
        }
      } else {
        await sendLocalFollowRequestByIdentity(
          { name: user.fullName, key: user.email || String(user.id || "") },
          { name: profileHeaderName, key: publicUserKey || (publicUserId ? String(publicUserId) : undefined) }
        );
        setPublicFollowStatus("pending");
      }
    } catch {
      Alert.alert(t("followFailed"), t("tryAgainMoment"));
    } finally {
      setFollowPublicBusy(false);
    }
  };

  const onPublicFollowPress = async () => {
    if (!token || !publicUserId || followPublicBusy) return;

    // Accept their pending request to follow you (fixes Requested vs Following confusion).
    if (publicReverseStatus === "pending" && incomingFollowId) {
      setFollowPublicBusy(true);
      try {
        await respondToFollowRequest(token, incomingFollowId, "accept");
        setPublicReverseStatus("accepted");
        setIncomingFollowId(null);
        setFollowersCount((v) => v + 1);
        setPublicCanFollowBack(publicFollowStatus !== "accepted" && publicFollowStatus !== "pending");
        await loadPublicProfileStats();
      } catch {
        Alert.alert(t("followFailed"), t("tryAgainMoment"));
      } finally {
        setFollowPublicBusy(false);
      }
      return;
    }

    if (publicFollowStatus === "pending") return;
    if (publicFollowStatus === "accepted") {
      setFollowPublicBusy(true);
      try {
        await unfollowUser(token, publicUserId);
        setPublicFollowStatus("none");
        setPublicCanFollowBack(publicReverseStatus === "accepted");
        if (publicIsPrivate) {
          setProfileContentRestricted(true);
          setUserPosts([]);
          publishActiveStories([]);
        }
      } catch {
        Alert.alert(t("followFailed"), t("tryAgainMoment"));
      } finally {
        setFollowPublicBusy(false);
      }
      return;
    }
    await followPublicUser();
  };

  const openPublicMessage = () => {
    if (!publicUserId) {
      Alert.alert(t("unavailable"), t("cannotOpenChat"));
      return;
    }
    navigation.navigate("DirectChat", {
      peerUserId: publicUserId,
      peerName: profileHeaderName,
      peerKey: publicUserKey || String(publicUserId),
      peerAvatarUrl: publicAvatarUrl
    });
  };

  const showDeactivatedGallery = isAccountDeactivated && !isPublicProfileView;

  useEffect(() => {
    if (!showDeactivatedGallery) return;
    setShareProfileOpen(false);
    setAvatarPreviewOpen(false);
    setProfileReelViewer(null);
  }, [showDeactivatedGallery]);

  const profileListHeader = useMemo(
    () => (
      <DeactivatedChromeWrap active={showDeactivatedGallery}>
      <>
        <View style={styles.profileCard}>
          <View style={styles.heroBannerWrap}>
            {displayCoverUrl ? (
              <Image source={{ uri: displayCoverUrl }} style={styles.coverImage} resizeMode="cover" />
            ) : (
              <LinearGradient
                colors={["#122B1A", "#1C4528", "#132219"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.coverGradient}
              >
                <View style={styles.coverPatternChip}>
                  <Ionicons name="leaf" size={12} color={LIME} />
                  <Text style={styles.coverPatternText}>CROPVIBE</Text>
                </View>
              </LinearGradient>
            )}
            <LinearGradient
              colors={["transparent", "rgba(18, 20, 18, 0.72)"]}
              style={styles.coverShade}
            />
          </View>

          <View style={styles.avatarBar}>
            <View style={[styles.avatarPresenceWrap, styles.avatarOnCover]}>
              <StoryRingAvatar
                uri={profileSubject?.avatarUrl}
                name={profileSubject?.fullName || profileSubject?.username || "U"}
                userId={isPublicProfileView ? publicUserId : user?.id}
                userName={profileSubject?.fullName || profileSubject?.username || publicUserName || ""}
                size={90}
                borderRadius={45}
                style={styles.avatar}
                onPressFallback={() => {
                  if (displayAvatarUrl) setAvatarPreviewOpen(true);
                }}
                accessibilityLabel={t("viewProfilePhoto")}
              />
              {isPublicProfileView ? (
                <PresenceDot userId={publicUserId} size={18} style={styles.avatarPresenceDot} />
              ) : null}
            </View>
            {!isPublicProfileView && user?.locationLabel?.trim() ? (
              <View style={styles.locationPill}>
                <Ionicons name="location-sharp" size={12} color={LIME} />
                <Text style={styles.locationPillText} numberOfLines={1}>
                  {user.locationLabel.trim()}
                </Text>
              </View>
            ) : (
              <View style={styles.roleBadgePill}>
                <Ionicons name="shield-checkmark" size={12} color={LIME} />
                <Text style={styles.roleBadgeText}>Verified Member</Text>
              </View>
            )}
          </View>

          <Text style={styles.profileDisplayName}>{profileSubject?.fullName}</Text>
          {profileHeaderHandle ? <Text style={styles.profileDisplayHandle}>{profileHeaderHandle}</Text> : null}

          {profileSubject?.bio?.trim() ? <Text style={styles.bio}>{profileSubject.bio.trim()}</Text> : null}

          {!isPublicProfileView && user?.website?.trim() ? (
            <Pressable
              style={styles.websiteRow}
              onPress={() => {
                const raw = user.website?.trim() || "";
                const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
                void Linking.openURL(href).catch(() => undefined);
              }}
            >
              <Ionicons name="link-outline" size={14} color={LIME} />
              <Text style={styles.websiteText} numberOfLines={1}>
                {user.website.trim()}
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.statsCard}>
            <View style={styles.statItem}>
              <Text style={styles.statValue}>{statsReady ? formatStatCount(profileModel?.posts ?? 0) : "—"}</Text>
              <Text style={styles.statLabel}>{t("posts")}</Text>
            </View>
            <View style={styles.statDivider} />
            {isPublicProfileView ? (
              <>
                <Pressable style={styles.statItem} onPress={() => void openFollowList("followers")}>
                  <Text style={styles.statValue}>{statsReady ? formatStatCount(profileModel?.followers ?? 0) : "—"}</Text>
                  <Text style={styles.statLabel}>{t("followers")}</Text>
                </Pressable>
                <View style={styles.statDivider} />
                <Pressable style={styles.statItem} onPress={() => void openFollowList("following")}>
                  <Text style={styles.statValue}>{statsReady ? formatStatCount(profileModel?.following ?? 0) : "—"}</Text>
                  <Text style={styles.statLabel}>{t("profileFollowing")}</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable style={styles.statItem} onPress={() => setActiveListType("followers")}>
                  <Text style={styles.statValue}>{statsReady ? formatStatCount(profileModel?.followers ?? 0) : "—"}</Text>
                  <Text style={styles.statLabel}>{t("followers")}</Text>
                </Pressable>
                <View style={styles.statDivider} />
                <Pressable style={styles.statItem} onPress={() => setActiveListType("following")}>
                  <Text style={styles.statValue}>{statsReady ? formatStatCount(profileModel?.following ?? 0) : "—"}</Text>
                  <Text style={styles.statLabel}>{t("profileFollowing")}</Text>
                </Pressable>
              </>
            )}
          </View>

          {isPublicProfileView && (mutualFollowLabel || mutualPeople.length > 0) ? (
            <View style={styles.mutualRow} collapsable={false}>
              {mutualPeople.length > 0 ? (
                <View style={styles.mutualAvatars} collapsable={false}>
                  {mutualPeople.slice(0, 3).map((person, idx) => (
                    <Pressable
                      key={person.userId}
                      style={[styles.mutualAvatarWrap, { marginLeft: idx === 0 ? 0 : -8, zIndex: 3 - idx }]}
                      onPress={() => openMutualProfile(person)}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={person.fullName}
                    >
                      <UserAvatar
                        uri={person.avatarUrl}
                        name={person.fullName}
                        size={22}
                        borderRadius={11}
                      />
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {mutualPeople.length > 0 ? (
                <View style={styles.mutualTextWrap} collapsable={false}>
                  <Text style={styles.mutualTextMuted}>{t("followedByPrefix") || "Followed by"} </Text>
                  <Pressable
                    onPress={() => openMutualProfile(mutualPeople[0])}
                    hitSlop={4}
                    accessibilityRole="link"
                    accessibilityLabel={mutualPeople[0].fullName}
                  >
                    <Text style={styles.mutualTextLink}>{mutualPeople[0].fullName}</Text>
                  </Pressable>
                  {mutualPeople.length === 2 ? (
                    <>
                      <Text style={styles.mutualTextMuted}> {t("followedByAnd") || "and"} </Text>
                      <Pressable
                        onPress={() => openMutualProfile(mutualPeople[1])}
                        hitSlop={4}
                        accessibilityRole="link"
                        accessibilityLabel={mutualPeople[1].fullName}
                      >
                        <Text style={styles.mutualTextLink}>{mutualPeople[1].fullName}</Text>
                      </Pressable>
                    </>
                  ) : null}
                  {(mutualTotalCount > 2) ? (
                    <>
                      <Text style={styles.mutualTextMuted}> {t("followedByAnd") || "and"} </Text>
                      <Pressable
                        onPress={openMutualsSheet}
                        hitSlop={4}
                        accessibilityRole="button"
                        accessibilityLabel={
                          t("followedByOthers", {
                            count: mutualOthersCount
                          }) || `${mutualOthersCount} others`
                        }
                      >
                        <Text style={styles.mutualTextLink}>
                          {t("followedByOthers", {
                            count: mutualOthersCount
                          }) || `${mutualOthersCount} others`}
                        </Text>
                      </Pressable>
                    </>
                  ) : null}
                </View>
              ) : mutualFollowLabel ? (
                <Text style={styles.mutualText} numberOfLines={2}>
                  {mutualFollowLabel}
                </Text>
              ) : null}
            </View>
          ) : null}

          {isPublicProfileView ? (
            <View style={styles.profileActionsRow}>
              <Pressable
                style={[styles.profileActionBtn, publicFollowIsPrimaryCta ? styles.profileFollowPrimaryBtn : null]}
                onPress={() => void onPublicFollowPress()}
                disabled={publicFollowDisabled}
              >
                <Ionicons
                  name={publicFollowIsPrimaryCta ? "person-add-outline" : "checkmark-circle-outline"}
                  size={16}
                  color={publicFollowIsPrimaryCta ? "#111111" : LIME}
                />
                <Text
                  style={[
                    styles.profileActionBtnText,
                    publicFollowIsPrimaryCta ? styles.profileFollowPrimaryBtnText : null
                  ]}
                >
                  {publicFollowLabel}
                </Text>
              </Pressable>
              <Pressable style={styles.profileActionBtn} onPress={openPublicMessage}>
                <Ionicons name="chatbubble-ellipses-outline" size={16} color={LIME} />
                <Text style={styles.profileActionBtnText}>{t("messageBtn")}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.profileActionsRow}>
              <Pressable style={styles.profileActionBtn} onPress={navigateToEditProfile}>
                <Ionicons name="create-outline" size={16} color={LIME} />
                <Text style={styles.profileActionBtnText}>{t("editProfile")}</Text>
              </Pressable>
              <Pressable style={[styles.profileActionBtn, styles.profilePrimaryLimeBtn]} onPress={handleShareProfile}>
                <Ionicons name="share-social-outline" size={16} color="#121412" />
                <Text style={styles.profileFollowPrimaryBtnText}>Share Profile</Text>
              </Pressable>
            </View>
          )}

          {!isPublicProfileView && isInstructor ? (
            <Pressable style={styles.studioBtn} onPress={() => navigation.navigate("InstructorStudio")}>
              <Ionicons name="school-outline" size={18} color={LIME} />
              <Text style={styles.studioText}>Instructor Studio</Text>
              <Ionicons name="chevron-forward" size={18} color={TEXT} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.gallerySection}>
          <View style={styles.iconTabsRow}>
            {galleryTabs.map((tabKey) => {
              const icons = PROFILE_TAB_ICONS[tabKey];
              const active = activeGalleryTab === tabKey;
              return (
                <Pressable
                  key={tabKey}
                  style={[styles.iconTab, active ? styles.iconTabActive : null]}
                  onPress={() => handleGalleryTabPress(tabKey)}
                >
                  <Ionicons
                    name={active ? icons.active : icons.inactive}
                    size={PROFILE_TAB_ICON}
                    color={active ? "#121412" : "#b4beb8"}
                  />
                </Pressable>
              );
            })}
          </View>
        </View>
      </>
      </DeactivatedChromeWrap>
    ),
    [
      activeGalleryTab,
      displayAvatarUrl,
      followPublicBusy,
      galleryTabs,
      handleGalleryTabPress,
      handleShareProfile,
      isInstructor,
      isPublicProfileView,
      mutualConnection?.mutualCount,
      mutualFollowLabel,
      mutualOthersCount,
      mutualPeople,
      mutualTotalCount,
      openFollowList,
      openMutualProfile,
      openMutualsSheet,
      openPublicMessage,
      profileModel?.followers,
      profileModel?.following,
      profileModel?.posts,
      statsReady,
      profileSubject?.avatarUrl,
      profileSubject?.bio,
      profileSubject?.fullName,
      user?.locationLabel,
      user?.website,
      displayCoverUrl,
      profileHeaderHandle,
      publicFollowLabel,
      publicFollowDisabled,
      publicFollowIsPrimaryCta,
      onPublicFollowPress,
      showDeactivatedGallery,
      t
    ]
  );

  const profileListEmpty = useMemo(() => {
    if (showDeactivatedGallery) {
      return <DeactivatedContentPlaceholder featureLabel="posts and reels" />;
    }
    if (galleryLoading) {
      return (
        <View style={styles.galleryLoadingWrap}>
          <ActivityIndicator size="small" color={LIME} />
        </View>
      );
    }
    if (isPublicProfileView && profileContentRestricted) {
      return (
        <View style={styles.galleryEmptyWrap}>
          <Ionicons name="lock-closed" size={36} color="#a8a8a8" style={{ marginBottom: 10 }} />
          <Text style={styles.galleryEmptyTitle}>This account is private</Text>
          <Text style={styles.galleryEmptySub}>
            Follow this account to see their posts, reels, and stories.
            {publicFollowStatus === "pending" ? " Your follow request is pending." : ""}
          </Text>
        </View>
      );
    }
    let title = isReelTab ? t("emptyReelsTitle") : t("emptyNothingTitle");
    let sub = isReelTab ? t("emptyReelsSub") : t("emptyDefaultSub");
    if (activeGalleryTab === "Reshared") {
      sub = t("resharedReelsEmpty");
    } else if (activeGalleryTab === "Tagged") {
      sub = t("taggedReelsEmpty");
    } else if (activeGalleryTab === "Bookmarks") {
      sub = t("savedReelsEmpty");
    }
    return (
      <View style={styles.galleryEmptyWrap}>
        <Text style={styles.galleryEmptyTitle}>{title}</Text>
        <Text style={styles.galleryEmptySub}>{sub}</Text>
      </View>
    );
  }, [
    activeGalleryTab,
    galleryLoading,
    isPublicProfileView,
    isReelTab,
    profileContentRestricted,
    publicFollowStatus,
    showDeactivatedGallery,
    t
  ]);

  return (
    <>
      <SafeAreaView style={styles.safeRoot} edges={["top"]}>
        {profileSubject ? (
          <View style={styles.topBar}>
            {isPublicProfileView ? (
              <Pressable style={styles.topBarBackBtn} hitSlop={8} accessibilityLabel="Back" onPress={() => navigation.goBack()}>
                <Ionicons name="chevron-back" size={26} color={TEXT} />
              </Pressable>
            ) : null}
            <DeactivatedChromeWrap active={showDeactivatedGallery} style={styles.topBarUsernameChrome}>
              <View style={[styles.topBarUsernameWrap, isPublicProfileView ? styles.topBarUsernameWrapPublic : null]}>
                <Text style={styles.topBarUsername} numberOfLines={1}>
                  {profileHeaderHandle ? profileHeaderHandle.replace(/^@/, "") : profileHeaderName}
                </Text>
              </View>
            </DeactivatedChromeWrap>
            {isPublicProfileView ? (
              <Pressable
                style={styles.topBarMenuBtn}
                hitSlop={8}
                accessibilityLabel="More options"
                onPress={() => {
                  if (!token || !publicUserId) {
                    if (Platform.OS === "web" && typeof window !== "undefined") {
                      window.alert("Please log in to manage blocked accounts.");
                    } else {
                      Alert.alert("Login required", "Please log in to block accounts.");
                    }
                    return;
                  }
                  setPublicProfileMenuOpen(true);
                }}
              >
                <Ionicons name="ellipsis-horizontal" size={24} color={TEXT} />
              </Pressable>
            ) : (
              <Pressable
                style={styles.topBarCircleBtn}
                hitSlop={8}
                accessibilityLabel="Menu"
                onPress={() => navigation.navigate("SettingsMenu")}
              >
                <Ionicons name="menu-outline" size={22} color={LIME} />
              </Pressable>
            )}
          </View>
        ) : null}

        {!profileSubject && !isPublicProfileView ? (
          <ScrollView style={styles.screen} contentContainerStyle={styles.scrollBottom}>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t("welcome")}</Text>
              <Text style={styles.cardSub}>{t("welcomeSub")}</Text>
              <Pressable style={styles.primaryBtn} onPress={() => navigation.reset({ index: 0, routes: [{ name: "InitialSetup" }] })}>
                <Ionicons name="log-in-outline" size={18} color={TEXT} />
                <Text style={styles.primaryBtnText}>{t("getStarted")}</Text>
              </Pressable>
            </View>
          </ScrollView>
        ) : profileSubject ? (
          <FlatList
            style={styles.screen}
            contentContainerStyle={styles.scrollBottom}
            data={showDeactivatedGallery || galleryLoading ? [] : visiblePosts}
            keyExtractor={(item) => String(item.id)}
            numColumns={3}
            renderItem={renderProfileGridItem}
            columnWrapperStyle={styles.gridRow}
            ListHeaderComponent={profileListHeader}
            ListEmptyComponent={profileListEmpty}
            initialNumToRender={12}
            maxToRenderPerBatch={9}
            windowSize={5}
            removeClippedSubviews={false}
            showsVerticalScrollIndicator={false}
            extraData={{ playing: profilePlayingPostId, previews: previewUriByPostId }}
          />
        ) : null}
      </SafeAreaView>

      <PostsReelViewerModal
        visible={!!profileReelViewer}
        posts={profileReelViewer?.posts ?? []}
        initialIndex={profileReelViewer?.initialIndex ?? 0}
        onClose={() => setProfileReelViewer(null)}
        onPostsChange={handleProfileReelPostsChange}
        canDeleteOwnPosts={canDeleteFromProfileGallery}
      />

      <Modal
        visible={publicProfileMenuOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setPublicProfileMenuOpen(false)}
      >
        <View style={styles.overlay}>
          <Pressable style={styles.overlayTapAboveSheet} onPress={() => setPublicProfileMenuOpen(false)} />
          <View style={styles.sheet} collapsable={false}>
            <View style={styles.profileShareHandle} />
            <Text style={styles.sheetTitle}>{t("profileOptions")}</Text>
            <Pressable
              style={styles.profileOptionRow}
              onPress={() => {
                setPublicProfileMenuOpen(false);
                setReportUserOpen(true);
              }}
            >
              <Ionicons name="flag-outline" size={22} color={LIME} />
              <View style={styles.profileOptionTextCol}>
                <Text style={styles.profileOptionTitle}>{t("reportOption")}</Text>
                <Text style={styles.profileOptionSub}>{t("reportOptionSub")}</Text>
              </View>
            </Pressable>
            {isPublicUserBlocked ? (
              <Pressable
                style={styles.profileOptionRow}
                disabled={blockActionBusy}
                onPress={() => void onUnblockPublicUser()}
              >
                <Ionicons name="checkmark-circle-outline" size={22} color={LIME} />
                <View style={styles.profileOptionTextCol}>
                  <Text style={styles.profileOptionTitle}>Unblock</Text>
                  <Text style={styles.profileOptionSub}>
                    Unblock {profileHeaderName}. You will see their posts again.
                  </Text>
                </View>
                {blockActionBusy ? <ActivityIndicator color={LIME} /> : null}
              </Pressable>
            ) : (
              <Pressable
                style={styles.profileOptionRow}
                disabled={blockActionBusy}
                onPress={() => void onBlockPublicUser()}
              >
                <Ionicons name="ban-outline" size={22} color="#ff6b6b" />
                <View style={styles.profileOptionTextCol}>
                  <Text style={[styles.profileOptionTitle, styles.profileOptionTitleDanger]}>Block</Text>
                  <Text style={styles.profileOptionSub}>
                    Block {profileHeaderName}. They won&apos;t see your posts, and you won&apos;t see theirs.
                  </Text>
                </View>
                {blockActionBusy ? <ActivityIndicator color={LIME} /> : null}
              </Pressable>
            )}
            <Pressable style={styles.profileOptionCancel} onPress={() => setPublicProfileMenuOpen(false)}>
              <Text style={styles.profileOptionCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <UserReportSheet
        visible={reportUserOpen}
        userId={publicUserId ?? null}
        userName={profileHeaderName}
        onClose={() => setReportUserOpen(false)}
        onBlockUser={!isPublicUserBlocked ? () => void onBlockPublicUser() : undefined}
      />

      <Modal
        visible={shareProfileOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setShareProfileOpen(false)}
      >
        <View style={styles.overlay}>
          <Pressable style={styles.overlayTapAboveSheet} onPress={() => setShareProfileOpen(false)} />
          <View style={styles.sheet} collapsable={false}>
            <View style={styles.profileShareHandle} />
            <View style={styles.profileShareSearchRow}>
              <Ionicons name="search" size={16} color={LIME} />
              <TextInput
                value={shareProfileSearch}
                onChangeText={setShareProfileSearch}
                placeholder={t("search")}
                placeholderTextColor={SURFACE_ALT}
                style={styles.profileShareSearchInput}
              />
              <Pressable style={styles.profileShareSearchAction} onPress={onShareProfileSystem}>
                <Ionicons name="person-add-outline" size={16} color={LIME} />
              </Pressable>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.profileSharePeopleRow}>
              {filteredProfileShareRecipients.length ? (
                filteredProfileShareRecipients.map((recipient) => (
                  <Pressable
                    key={recipient.id}
                    style={styles.profileSharePersonItem}
                    onPress={() => void handleSendProfileToRecipient(recipient)}
                    disabled={!!shareBusyByUserId[recipient.id]}
                  >
                    <View style={styles.profileSharePersonAvatar}>
                      {shareBusyByUserId[recipient.id] ? (
                        <Ionicons name="checkmark" size={18} color={LIME} />
                      ) : (
                        <UserAvatar
                          uri={recipient.avatarUrl}
                          name={recipient.name}
                          size={52}
                          borderRadius={26}
                        />
                      )}
                    </View>
                    <Text style={styles.profileSharePersonName} numberOfLines={1}>{recipient.name}</Text>
                  </Pressable>
                ))
              ) : (
                <Text style={styles.sheetEmpty}>{t("noChatsFound")}</Text>
              )}
            </ScrollView>
            <View style={styles.profileShareFooterRow}>
              <Pressable style={styles.profileShareFooterAction} onPress={onShareProfileSystem}>
                <View style={styles.profileShareFooterIcon}><Ionicons name="add-circle-outline" size={20} color={LIME} /></View>
                <Text style={styles.profileShareFooterText}>{t("addToStory")}</Text>
              </Pressable>
              <Pressable style={styles.profileShareFooterAction} onPress={onCopyProfileLink}>
                <View style={styles.profileShareFooterIcon}><Ionicons name="link-outline" size={20} color={LIME} /></View>
                <Text style={styles.profileShareFooterText}>{t("copyLink")}</Text>
              </Pressable>
              <Pressable style={styles.profileShareFooterAction} onPress={onShareProfileSystem}>
                <View style={styles.profileShareFooterIcon}><Ionicons name="open-outline" size={20} color={LIME} /></View>
                <Text style={styles.profileShareFooterText}>Share To..</Text>
              </Pressable>
              <Pressable style={styles.profileShareFooterAction} onPress={onShareProfileToWhatsApp}>
                <View style={styles.profileShareFooterIcon}><Ionicons name="logo-whatsapp" size={20} color={LIME} /></View>
                <Text style={styles.profileShareFooterText}>{t("whatsapp")}</Text>
              </Pressable>
              <Pressable style={styles.profileShareFooterAction} onPress={onShareProfileSystem}>
                <View style={styles.profileShareFooterIcon}><Ionicons name="chatbubble-ellipses-outline" size={20} color={LIME} /></View>
                <Text style={styles.profileShareFooterText}>{t("messenger")}</Text>
              </Pressable>
              <Pressable style={styles.profileShareFooterAction} onPress={onShareProfileSystem}>
                <View style={styles.profileShareFooterIcon}><Ionicons name="logo-snapchat" size={20} color={LIME} /></View>
                <Text style={styles.profileShareFooterText}>{t("snapchat")}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!activeListType}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setFollowingActionMenuFor(null);
          setActiveListType(null);
        }}
      >
        <View style={styles.overlay}>
          <Pressable
            style={styles.overlayTapAboveSheet}
            onPress={() => {
              setFollowingActionMenuFor(null);
              setActiveListType(null);
            }}
          />
          <View style={styles.sheet} collapsable={false}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{activeListType === "followers" ? t("followers") : t("profileFollowing")}</Text>
              <Pressable
                onPress={() => {
                  setFollowingActionMenuFor(null);
                  setActiveListType(null);
                }}
              >
                <Ionicons name="close" size={22} color={TEXT} />
              </Pressable>
            </View>
            <ScrollView
              style={[styles.sheetScroll, { maxHeight: Math.min(440, Math.round(windowHeight * 0.52)) }]}
              contentContainerStyle={styles.sheetBody}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              bounces={false}
            >
              {(activeListType === "followers" ? followersList : followingList).length === 0 ? (
                <Text style={styles.sheetEmpty}>
                  {publicListLoading ? "Loading…" : t("noUsersFound")}
                </Text>
              ) : (
                (activeListType === "followers" ? followersList : followingList).map((person, idx) => {
                  const rowId = personUniqueId(person);
                  const isFollowingMenuOpen = activeListType === "following" && followingActionMenuFor === rowId;
                  return (
                    <View key={`${person.key || person.name}-${idx}`} style={[styles.personRow, isFollowingMenuOpen ? styles.personRowMenuOpen : null]}>
                      <UserAvatar
                        uri={person.avatarUrl}
                        name={person.name}
                        size={40}
                        borderRadius={20}
                        style={styles.personListAvatar}
                      />
                      <Text style={styles.personName} numberOfLines={2}>
                        {person.name}
                      </Text>
                      {isPublicProfileView ? null : activeListType === "followers" ? (
                        <View style={styles.personActionsRow} collapsable={false}>
                          <Pressable style={styles.messageBtn} onPress={() => openPersonChat(person)}>
                            <Text style={styles.messageBtnText}>Message</Text>
                          </Pressable>
                          <TouchableOpacity
                            activeOpacity={0.75}
                            style={styles.iconDangerBtn}
                            hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                            onPress={() => confirmRemoveFollower(person)}
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${person.name} from followers`}
                          >
                            <Ionicons name="close" size={16} color={TEXT} />
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <View style={styles.personActionsRow}>
                          <Pressable style={styles.messageBtn} onPress={() => openPersonChat(person)}>
                            <Text style={styles.messageBtnText}>Message</Text>
                          </Pressable>
                          <Pressable style={styles.iconMoreBtn} hitSlop={10} onPress={() => toggleFollowingActions(person)}>
                            <Ionicons name="ellipsis-vertical" size={17} color={TEXT} />
                          </Pressable>
                          {isFollowingMenuOpen ? (
                            <View style={styles.followingMenuInlineRow}>
                              <Pressable
                                style={styles.followingMenuItem}
                                onPress={() => {
                                  setFollowingActionMenuFor(null);
                                  void unfollowFromFollowingList(person);
                                }}
                              >
                                <Text style={styles.followingMenuItemText}>Unfollow</Text>
                              </Pressable>
                            </View>
                          ) : null}
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={mutualsSheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setMutualsSheetOpen(false)}
      >
        <View style={styles.overlay}>
          <Pressable style={styles.overlayTapAboveSheet} onPress={() => setMutualsSheetOpen(false)} />
          <View style={styles.sheet} collapsable={false}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{t("mutualConnections") || "Mutual connections"}</Text>
              <Pressable onPress={() => setMutualsSheetOpen(false)}>
                <Ionicons name="close" size={22} color={TEXT} />
              </Pressable>
            </View>
            <ScrollView
              style={[styles.sheetScroll, { maxHeight: Math.min(440, Math.round(windowHeight * 0.52)) }]}
              contentContainerStyle={styles.sheetBody}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              bounces={false}
            >
              {mutualPeople.length === 0 ? (
                <Text style={styles.sheetEmpty}>{t("noUsersFound")}</Text>
              ) : (
                mutualPeople.map((person) => (
                  <Pressable
                    key={person.userId}
                    style={styles.personRow}
                    onPress={() => openMutualProfile(person)}
                  >
                    <UserAvatar
                      uri={person.avatarUrl}
                      name={person.fullName}
                      size={40}
                      borderRadius={20}
                      style={styles.personListAvatar}
                    />
                    <Text style={styles.personName} numberOfLines={2}>
                      {person.fullName}
                    </Text>
                    <Ionicons name="chevron-forward" size={18} color={TEXT} style={{ opacity: 0.45 }} />
                  </Pressable>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!followerRemoveConfirm}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={dismissRemoveFollowerConfirm}
      >
        <View style={styles.confirmOverlayRoot}>
          <Pressable style={styles.confirmBackdrop} onPress={dismissRemoveFollowerConfirm} accessibilityLabel="Dismiss" />
          <View style={styles.confirmCard} accessibilityViewIsModal>
            <Text style={styles.confirmTitle}>Remove follower?</Text>
            <Text style={styles.confirmBody}>
              <Text style={styles.confirmName}>{followerRemoveConfirm?.name}</Text>
              <Text style={styles.confirmBodyMuted}> will be removed from your followers.</Text>
            </Text>
            <View style={styles.confirmActions}>
              <Pressable
                style={[styles.confirmBtnSecondary, removeFollowerBusy && styles.confirmBtnDisabled]}
                onPress={dismissRemoveFollowerConfirm}
                disabled={removeFollowerBusy}
              >
                <Text style={styles.confirmBtnSecondaryText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.confirmBtnDanger, removeFollowerBusy && styles.confirmBtnDisabled]}
                onPress={() => void executeRemoveFollower()}
                disabled={removeFollowerBusy}
              >
                <Text style={styles.confirmBtnDangerText}>{removeFollowerBusy ? "…" : "Remove"}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={avatarPreviewOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAvatarPreviewOpen(false)}
      >
        <View style={styles.avatarPreviewRoot}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setAvatarPreviewOpen(false)} accessibilityLabel="Close preview" />
          <View style={styles.avatarPreviewLayer} pointerEvents="box-none">
            <View
              style={[
                styles.avatarPreviewCircle,
                {
                  width: avatarPreviewSize,
                  height: avatarPreviewSize,
                  borderRadius: avatarPreviewSize / 2
                }
              ]}
            >
              {displayAvatarUrl ? (
                <Image
                  source={{ uri: displayAvatarUrl }}
                  style={{ width: avatarPreviewSize, height: avatarPreviewSize }}
                  resizeMode="cover"
                />
              ) : null}
            </View>
            <Pressable
              onPress={() => setAvatarPreviewOpen(false)}
              style={[styles.avatarPreviewClose, { top: floatingTopInset }]}
              hitSlop={12}
            >
              <Ionicons name="close-circle" size={44} color="rgba(255,255,255,0.92)" />
            </Pressable>
          </View>
        </View>
      </Modal>

    </>
  );
}

const styles = StyleSheet.create({
  safeRoot: { flex: 1, backgroundColor: PAGE_BG },
  screen: { flex: 1, backgroundColor: PAGE_BG },
  scrollBottom: { paddingBottom: 100 },

  topBar: {
    width: "100%",
    alignSelf: "stretch",
    height: PROFILE_HEADER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    backgroundColor: "#161916",
    borderBottomWidth: 1,
    borderBottomColor: SURFACE_ALT
  },
  topBarUsernameWrap: {
    flex: 1,
    marginRight: 12,
    justifyContent: "center",
    alignItems: "flex-start",
    minWidth: 0
  },
  topBarUsernameChrome: {
    flex: 1,
    minWidth: 0
  },
  topBarUsername: {
    fontSize: 16,
    fontWeight: "800",
    color: LIME,
    lineHeight: 20,
    textAlign: "left"
  },
  topBarMenuBtn: {
    flexShrink: 0,
    marginLeft: "auto"
  },
  topBarCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    marginLeft: "auto"
  },
  topBarBackBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    marginRight: 4
  },
  topBarUsernameWrapPublic: {
    alignItems: "flex-start"
  },
  menuIcon: {
    width: 34,
    height: 34
  },

  card: {
    margin: 12,
    borderRadius: 16,
    backgroundColor: PAGE_BG,
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    padding: 16
  },
  cardTitle: { fontSize: 20, fontWeight: "900", color: TEXT },
  cardSub: { marginTop: 6, color: TEXT, opacity: 0.62, fontWeight: "600", lineHeight: 18 },
  primaryBtn: {
    marginTop: 16,
    borderRadius: 14,
    backgroundColor: SURFACE,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8
  },
  primaryBtnText: { color: TEXT, fontWeight: "900" },

  profileCard: {
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: PAGE_BG,
    paddingBottom: 4
  },
  heroBannerWrap: {
    width: "100%",
    height: 124,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: "#162419",
    position: "relative",
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.16)"
  },
  coverImage: {
    width: "100%",
    height: "100%",
    backgroundColor: "#162419"
  },
  coverGradient: {
    width: "100%",
    height: "100%",
    padding: 14,
    justifyContent: "flex-start",
    alignItems: "flex-end"
  },
  coverPatternChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(18,20,18,0.68)",
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.28)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999
  },
  coverPatternText: {
    color: LIME,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1
  },
  coverShade: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 52
  },
  avatarBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    gap: 10
  },
  /** Pulls the avatar up so its top half sits on the cover, ringed in the page colour and lime accent. */
  avatarOnCover: {
    marginTop: -46,
    marginLeft: 0,
    padding: 3,
    borderRadius: 48,
    backgroundColor: PAGE_BG,
    borderWidth: 3,
    borderColor: LIME
  },
  locationPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    maxWidth: "56%",
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    marginBottom: 4
  },
  locationPillText: {
    color: TEXT,
    fontSize: 12,
    fontWeight: "600",
    opacity: 0.88
  },
  roleBadgePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(201,255,53,0.12)",
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.28)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 4
  },
  roleBadgeText: {
    color: LIME,
    fontSize: 11,
    fontWeight: "700"
  },
  websiteRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start"
  },
  websiteText: {
    color: LIME,
    fontSize: 13,
    fontWeight: "700"
  },
  headerMidRow: { flexDirection: "row", alignItems: "center", gap: 16 },
  headerInfo: { flex: 1, minWidth: 0 },
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44
  },
  avatarPresenceWrap: {
    position: "relative"
  },
  avatarPresenceDot: {
    right: 2,
    bottom: 2
  },
  avatarPressable: { borderRadius: 44 },
  avatarPreviewRoot: { flex: 1, backgroundColor: "rgba(0,0,0,0.88)" },
  avatarPreviewLayer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    alignItems: "center"
  },
  avatarPreviewCircle: {
    overflow: "hidden",
    borderWidth: 3,
    borderColor: LIME
  },
  avatarPreviewClose: { position: "absolute", right: 14, zIndex: 4 },

  statsCard: {
    marginTop: 16,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SURFACE,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    paddingVertical: 12
  },
  statsRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  statItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 0,
    paddingHorizontal: 6
  },
  statValue: { fontWeight: "800", color: TEXT, fontSize: 17, textAlign: "center" },
  statLabel: {
    marginTop: 3,
    color: TEXT,
    opacity: 0.65,
    fontWeight: "600",
    fontSize: 12,
    lineHeight: 14,
    textAlign: "center"
  },
  statDivider: {
    width: 1,
    height: 28,
    backgroundColor: SURFACE_ALT
  },

  bio: { marginTop: 14, color: TEXT, fontWeight: "500", fontSize: 13, lineHeight: 19 },
  mutualRow: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingRight: 8
  },
  mutualAvatars: {
    flexDirection: "row",
    alignItems: "center"
  },
  mutualAvatarWrap: {
    borderWidth: 1.5,
    borderColor: PAGE_BG,
    borderRadius: 12,
    overflow: "hidden"
  },
  mutualText: {
    flex: 1,
    color: "#c8cdd2",
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 17
  },
  mutualTextWrap: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center"
  },
  mutualTextMuted: {
    color: "#c8cdd2",
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 17
  },
  mutualTextLink: {
    color: "#e8ecf0",
    fontSize: 12,
    fontWeight: "800",
    lineHeight: 17
  },
  profileDisplayName: {
    marginTop: 12,
    color: TEXT,
    fontWeight: "800",
    fontSize: 20,
    letterSpacing: -0.2
  },
  profileDisplayHandle: {
    marginTop: 2,
    color: TEXT,
    opacity: 0.62,
    fontWeight: "600",
    fontSize: 13
  },

  profileActionsRow: {
    marginTop: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  profileActionBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 999,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  profilePrimaryLimeBtn: {
    backgroundColor: LIME,
    borderColor: LIME
  },
  profileActionBtnText: { color: TEXT, fontWeight: "700", fontSize: 14 },
  profileFollowPrimaryBtn: { backgroundColor: LIME, borderColor: LIME },
  profileFollowPrimaryBtnText: { color: "#111111", fontWeight: "800" },

  studioBtn: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderColor: SURFACE_ALT
  },
  studioText: { flex: 1, fontWeight: "900", color: TEXT, fontSize: 14 },
  logoutLink: { marginTop: 10, alignSelf: "center", paddingVertical: 6 },
  logoutLinkText: { color: TEXT, opacity: 0.62, fontWeight: "700", fontSize: 13, textDecorationLine: "underline" },

  gallerySection: { marginTop: 18, marginBottom: 16 },
  galleryLoadingWrap: { width: "100%", alignItems: "center", justifyContent: "center", paddingVertical: 48 },
  galleryEmptyWrap: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 48,
    gap: 8
  },
  galleryEmptyTitle: { color: TEXT, fontSize: 16, fontWeight: "700", textAlign: "center" },
  galleryEmptySub: { color: "#a8a8a8", fontSize: 14, textAlign: "center", lineHeight: 20 },
  iconTabsRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SURFACE,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    padding: 4,
    marginTop: 14,
    marginHorizontal: 16,
    marginBottom: 10,
    gap: 4
  },
  iconTab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 0,
    paddingVertical: 9,
    borderRadius: 12
  },
  iconTabActive: {
    backgroundColor: LIME
  },
  profileTabIcon: { width: PROFILE_TAB_ICON, height: PROFILE_TAB_ICON },
  iconTabUnderline: { marginTop: 8, height: 2, width: 32, backgroundColor: LIME, borderRadius: 2 },
  iconTabSpacer: { marginTop: 8, height: 2, width: 32 },

  gridList: { width: "100%" },
  gridRow: { gap: 2, marginBottom: 2 },
  gridTile: { overflow: "hidden", position: "relative" },
  gridImage: { width: "100%", height: "100%" },
  gridPlayBadge: {
    position: "absolute",
    top: 8,
    right: 8
  },
  gridVideoIcon: { width: 20, height: 20 },
  gridPlaceholder: {},
  gridVideoBg: { backgroundColor: PAGE_BG },
  gridVideoPlaceholder: { alignItems: "center", justifyContent: "center" },
  gridPastelA: { backgroundColor: SURFACE },
  gridPastelB: { backgroundColor: SURFACE_ALT },
  gridPastelC: { backgroundColor: SURFACE },

  emptyWrap: {
    width: "100%",
    alignItems: "center",
    paddingVertical: 28,
    gap: 8
  },
  emptyText: { color: TEXT, opacity: 0.62, fontWeight: "700", textAlign: "center" },
  emptySub: { color: TEXT, opacity: 0.62, fontSize: 14, textAlign: "center", marginTop: 8 },

  reelPlayerRoot: { flex: 1, backgroundColor: REEL_GRID_TILE_A },
  imageViewerRoot: { flex: 1, backgroundColor: REEL_GRID_TILE_B },
  gridGalleryBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    alignItems: "center",
    justifyContent: "center"
  },
  reelCloseBtn: {
    position: "absolute",
    top: 44,
    right: 16,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: SURFACE,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    zIndex: 10
  },
  reelDeleteBtn: {
    position: "absolute",
    top: 44,
    left: 16,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: SURFACE,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    zIndex: 10
  },
  reelCaptionWrap: {
    position: "absolute",
    left: 16,
    right: 64,
    bottom: 28,
    gap: 4
  },
  reelCaptionAuthor: { color: TEXT, fontWeight: "900", fontSize: 15 },
  reelCaptionText: { color: TEXT, opacity: 0.72, fontWeight: "600", fontSize: 13 },

  overlay: {
    flex: 1,
    backgroundColor: "rgba(38,38,38,0.72)"
  },
  /** Only the dimmed area above the sheet — does not stack under the sheet, so row buttons receive touches. */
  overlayTapAboveSheet: {
    flex: 1,
    width: "100%"
  },
  sheet: {
    backgroundColor: PAGE_BG,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    maxHeight: "72%",
    width: "100%",
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 16,
    borderTopWidth: 1,
    borderColor: SURFACE_ALT,
    elevation: 12
  },
  sheetScroll: {
    flexGrow: 0
  },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { color: TEXT, fontWeight: "900", fontSize: 17 },
  sheetBody: { paddingTop: 12, gap: 10 },
  sheetEmpty: { color: TEXT, opacity: 0.62, fontWeight: "700" },
  profileOptionRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: SURFACE_ALT
  },
  profileOptionTextCol: { flex: 1, gap: 4 },
  profileOptionTitle: { color: TEXT, fontSize: 16, fontWeight: "700" },
  profileOptionTitleDanger: { color: "#ff6b6b" },
  profileOptionSub: { color: TEXT, opacity: 0.62, fontSize: 13, lineHeight: 18 },
  profileOptionCancel: {
    marginTop: 8,
    alignItems: "center",
    paddingVertical: 14
  },
  profileOptionCancelText: { color: TEXT, fontSize: 15, fontWeight: "700" },
  personRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    backgroundColor: SURFACE
  },
  personRowMenuOpen: { zIndex: 40 },
  personListAvatar: { marginRight: 10, flexShrink: 0 },
  personName: {
    color: TEXT,
    fontWeight: "800",
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    marginRight: 10
  },
  personActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
    position: "relative",
    zIndex: 4
  },
  messageBtn: { backgroundColor: SURFACE_ALT, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  messageBtnText: { color: TEXT, fontWeight: "900", fontSize: 12 },
  iconDangerBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: SURFACE_ALT,
    borderWidth: 1,
    borderColor: SURFACE,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 6
  },
  iconMoreBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2
  },
  followingMenuInlineRow: {
    position: "absolute",
    right: 42,
    top: 2,
    minWidth: 132,
    borderRadius: 10,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    overflow: "hidden",
    zIndex: 20
  },
  followingMenuItem: {
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  followingMenuItemText: {
    color: TEXT,
    fontWeight: "800",
    fontSize: 12
  },
  followBackBtn: { backgroundColor: LIME, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  followBackBtnText: { color: "#111111", fontWeight: "900", fontSize: 12 },
  requestedPill: { backgroundColor: SURFACE, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  requestedPillText: { color: TEXT, opacity: 0.72, fontWeight: "800", fontSize: 12 },
  followingPill: { backgroundColor: SURFACE_ALT, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  followingPillText: { color: TEXT, fontWeight: "800", fontSize: 12 },
  unfollowBtn: { backgroundColor: SURFACE, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  unfollowBtnText: { color: TEXT, fontWeight: "800", fontSize: 12 },

  confirmOverlayRoot: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 28
  },
  confirmBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(38,38,38,0.82)"
  },
  confirmCard: {
    width: "100%",
    maxWidth: 340,
    backgroundColor: PAGE_BG,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    padding: 22,
    zIndex: 2,
    elevation: 16
  },
  confirmTitle: {
    color: TEXT,
    fontSize: 19,
    fontWeight: "900",
    textAlign: "center",
    marginBottom: 12
  },
  confirmBody: {
    color: TEXT,
    opacity: 0.62,
    fontSize: 15,
    fontWeight: "600",
    lineHeight: 22,
    textAlign: "center",
    marginBottom: 22
  },
  confirmName: { color: LIME, fontWeight: "800" },
  confirmBodyMuted: { color: TEXT, opacity: 0.62, fontWeight: "600" },
  confirmActions: { flexDirection: "row", gap: 12, justifyContent: "center" },
  confirmBtnSecondary: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: SURFACE_ALT,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SURFACE
  },
  confirmBtnSecondaryText: { color: TEXT, fontWeight: "900", fontSize: 15 },
  confirmBtnDanger: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SURFACE_ALT,
    borderWidth: 1,
    borderColor: SURFACE
  },
  confirmBtnDangerText: { color: TEXT, fontWeight: "900", fontSize: 15 },
  confirmBtnDisabled: { opacity: 0.55 },

  profileShareHandle: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: SURFACE_ALT,
    marginBottom: 10
  },
  profileShareSearchRow: {
    marginTop: 4,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    backgroundColor: SURFACE,
    paddingHorizontal: 10,
    gap: 8
  },
  profileShareSearchInput: { flex: 1, color: TEXT, fontSize: 13, fontWeight: "600", paddingVertical: 9 },
  profileShareSearchAction: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SURFACE_ALT
  },
  profileSharePeopleRow: {
    gap: 10,
    paddingTop: 12,
    paddingBottom: 8
  },
  profileSharePersonItem: { alignItems: "center", width: 70 },
  profileSharePersonAvatar: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SURFACE
  },
  profileSharePersonName: { marginTop: 6, color: TEXT, fontSize: 11, fontWeight: "700", textAlign: "center" },
  profileShareFooterRow: {
    marginTop: 6,
    borderTopWidth: 1,
    borderColor: SURFACE_ALT,
    paddingTop: 12,
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10
  },
  profileShareFooterAction: { alignItems: "center", gap: 6, flex: 1 },
  profileShareFooterIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: SURFACE_ALT,
    backgroundColor: SURFACE
  },
  profileShareFooterText: { color: TEXT, opacity: 0.62, fontSize: 9, fontWeight: "700", textAlign: "center" }
});
