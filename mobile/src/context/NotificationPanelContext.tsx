import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Alert, Image, InteractionManager, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppIsActive } from "../hooks/useAppIsActive";
import { useTopChromeInset } from "../theme/topChromeInset";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useAuth } from "../auth/AuthContext";
import {
  blockUser,
  fetchActiveHomeStories,
  fetchHomePost,
  fetchMessageThreads,
  fetchMyRentalBookings,
  fetchRelationships,
  markAllSocialNotificationsRead,
  markSocialNotificationRead,
  removeFollower,
  respondToFollowRequest,
  sendFollowRequest,
  type CustomerRentalBooking
} from "../services/api";
import {
  getLocalRelationshipMapByNames,
  markLocalAcceptedSeen,
  markLocalDeclinedSeen,
  respondLocalFollowRequest,
  sendLocalFollowRequestByIdentity
} from "../social/localFollowStore";
import { markLocalEngagementRead } from "../social/localEngagementStore";
import { rememberBlockedUser } from "../social/blockedUsers";
import {
  fetchNotificationFeedSnapshot,
  flattenNotificationFeedSnapshot,
  seenWatermarkMs
} from "../social/notificationFeedSnapshot";
import { APP_LIME } from "../theme/appColors";
import { NotificationPostThumb } from "../components/NotificationPostThumb";
import { SwipeActionsRow, type SwipeAction } from "../components/SwipeActionsRow";
import { StoryRingAvatar } from "../components/StoryRingAvatar";
import { useLanguage } from "../localization/LanguageContext";
import { navigateToJoinLive, navigateToMyProfile, navigateToPublicProfile, navigateToRentalCart, navigateToWeather, navigationRef } from "../navigation/navigationRef";
import { isoToDisplayDate, minutesLeft, parseRentalNotificationPayload } from "../screens/rental/rentalBookingTime";
import { getRentalCart, subscribeRentalCart, type RentalCartLine } from "../screens/rental/rentalCart";
import { getServerNow } from "../services/serverClock";
import {
  hasSharedPostViewerListener,
  queueOpenSharedPostViewer
} from "../navigation/sharedPostViewerBridge";
import { onDirectRead, onDirectThreadUpdate, onNotificationSync } from "../services/socketChat";
import {
  registerNotificationSheetCloser,
  registerNotificationSheetOpener,
  registerNotificationSheetSuppress,
  registerNotificationSheetBackHandler,
  setNotificationSheetOpen,
  suppressNotificationSheet
} from "../navigation/notificationSheetBridge";
import { setFeedPlaybackSuspended } from "../navigation/feedPlaybackBridge";
import { queueJoinLive } from "../navigation/liveJoinBridge";
import { queueOpenLiveCreate } from "../navigation/liveCreateBridge";
import { publishActiveStories } from "../navigation/storyActivityBridge";
import { stripLegacyCloudinaryUrl } from "../utils/mediaUrls";

type NotificationPanelContextValue = {
  sheetOpen: boolean;
  openNotificationSheet: () => void;
  closeNotificationSheet: () => void;
  notificationUnreadCount: number;
  messageUnreadCount: number;
  /** Recompute chat tab badge from the server (call when inbox focuses / messages are read). */
  refreshMessageUnread: () => Promise<void>;
  /** Apply badge from an already-loaded thread list (avoids a second fetch). */
  syncMessageUnreadFromThreads: (threads: Array<{ unreadCount?: number | null }>) => void;
};

const NotificationPanelContext = createContext<NotificationPanelContextValue | null>(null);

export function useNotificationPanel(): NotificationPanelContextValue {
  const ctx = useContext(NotificationPanelContext);
  if (!ctx) {
    throw new Error("useNotificationPanel must be used within NotificationPanelProvider");
  }
  return ctx;
}

export function NotificationPanelProvider({ children }: { children: React.ReactNode }) {
  const { token, user } = useAuth();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const topChromeInset = useTopChromeInset();
  const appIsActive = useAppIsActive();
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Keep sheet mounted but invisible while a fullscreen reel opened from notifications is showing. */
  const [sheetSuppressed, setSheetSuppressed] = useState(false);
  const [pending, setPending] = useState<any[]>([]);
  const [accepted, setAccepted] = useState<any[]>([]);
  const [declined, setDeclined] = useState<any[]>([]);
  const [followBackStatusByKey, setFollowBackStatusByKey] = useState<Record<string, "none" | "pending" | "accepted">>({});
  const [followBackQueue, setFollowBackQueue] = useState<any[]>([]);
  const followBackQueueRef = useRef<any[]>([]);
  useEffect(() => {
    followBackQueueRef.current = followBackQueue;
  }, [followBackQueue]);
  const [followBackPromptByKey, setFollowBackPromptByKey] = useState<Record<string, boolean>>({});
  const [postLikes, setPostLikes] = useState<any[]>([]);
  const [postComments, setPostComments] = useState<any[]>([]);
  const [liveStarts, setLiveStarts] = useState<any[]>([]);
  const [newFollows, setNewFollows] = useState<any[]>([]);
  const [serverUnreadCount, setServerUnreadCount] = useState(0);
  const [lastSeenMs, setLastSeenMs] = useState(0);
  const [lastSeenReady, setLastSeenReady] = useState(false);
  const [messageUnreadCount, setMessageUnreadCount] = useState(0);
  const [followRequestsExpanded, setFollowRequestsExpanded] = useState(false);
  const followRequestsExpandedRef = useRef(followRequestsExpanded);
  followRequestsExpandedRef.current = followRequestsExpanded;
  const [notifFilter, setNotifFilter] = useState<"all" | "bookings" | "social">("all");
  const [showAllNotifications, setShowAllNotifications] = useState(false);
  const [listScrollEnabled, setListScrollEnabled] = useState(true);
  const [dismissedReady, setDismissedReady] = useState(false);
  const [bookingStatuses, setBookingStatuses] = useState<Record<number, string>>({});
  const [paymentDueAt, setPaymentDueAt] = useState<Record<number, string | null>>({});
  const [rentalBookings, setRentalBookings] = useState<CustomerRentalBooking[]>([]);
  const [cartPaymentLines, setCartPaymentLines] = useState<RentalCartLine[]>([]);
  const [cartUpdatedAt, setCartUpdatedAt] = useState<string>(() => new Date().toISOString());
  const [bookingClock, setBookingClock] = useState(getServerNow);

  const viewerUserId = useMemo(() => {
    const parsed = Number(user?.id);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [user?.id]);

  const notificationSeenKey = useMemo(() => {
    if (viewerUserId) return `agrovibes.notifications.lastSeen.v2.uid.${viewerUserId}`;
    const identity = String(user?.email || user?.fullName || "guest").toLowerCase();
    return `agrovibes.notifications.lastSeen.v2.${identity}`;
  }, [user?.email, user?.fullName, viewerUserId]);

  const dismissedStorageKey = useMemo(() => {
    if (viewerUserId) return `agrovibes.notifications.dismissed.v1.uid.${viewerUserId}`;
    const identity = String(user?.email || user?.fullName || "guest").toLowerCase();
    return `agrovibes.notifications.dismissed.v1.${identity}`;
  }, [user?.email, user?.fullName, viewerUserId]);

  const lastSeenMsRef = useRef(0);
  lastSeenMsRef.current = lastSeenMs;
  const sheetOpenRef = useRef(false);
  sheetOpenRef.current = sheetOpen;
  const dismissedIdsRef = useRef<Set<string>>(new Set());

  const persistLastSeenMs = useCallback(
    async (ms: number) => {
      const next = Math.max(ms, lastSeenMsRef.current);
      if (!Number.isFinite(next) || next <= 0) return;
      lastSeenMsRef.current = next;
      setLastSeenMs(next);
      try {
        await AsyncStorage.setItem(notificationSeenKey, String(next));
      } catch {
        // no-op
      }
    },
    [notificationSeenKey]
  );

  const bumpLastSeenFromEntry = useCallback(
    (entry: any) => {
      const ts = Date.parse(String(entry?.createdAt || ""));
      const next =
        Number.isFinite(ts) && ts > 0 ? Math.max(lastSeenMsRef.current, ts) : Date.now();
      setLastSeenMs(next);
      lastSeenMsRef.current = next;
      void AsyncStorage.setItem(notificationSeenKey, String(next)).catch(() => {});
    },
    [notificationSeenKey]
  );

  const notificationEntryId = useCallback((entry: any) => {
    if (entry?.id == null) return "";
    return String(entry.id);
  }, []);

  const filterOutNotificationEntry = useCallback(
    (list: any[], entry: any) => {
      const entryId = notificationEntryId(entry);
      if (!entryId) return list;
      return list.filter((n) => String(n?.id) !== entryId);
    },
    [notificationEntryId]
  );

  const filterDismissedNotifications = useCallback((list: any[]) => {
    const dismissed = dismissedIdsRef.current;
    if (!dismissed.size) return list;
    return list.filter((n) => !dismissed.has(String(n?.id)));
  }, []);

  const mergeNotificationEntries = useCallback((prev: any[], incoming: any[]) => {
    const byKey = new Map<string, any>();
    const put = (row: any) => {
      const key = `${row?.isLocal ? "l" : "r"}:${String(row?.id ?? "")}`;
      if (!key.endsWith(":")) byKey.set(key, row);
    };
    for (const row of prev) put(row);
    for (const row of incoming) put(row);
    return [...byKey.values()].sort((a, b) => {
      const ta = Date.parse(String(a?.createdAt || "")) || 0;
      const tb = Date.parse(String(b?.createdAt || "")) || 0;
      return tb - ta;
    });
  }, []);

  const persistDismissedId = useCallback(
    async (entryId: string) => {
      if (!entryId) return;
      dismissedIdsRef.current.add(entryId);
      try {
        await AsyncStorage.setItem(dismissedStorageKey, JSON.stringify([...dismissedIdsRef.current]));
      } catch {
        // no-op
      }
    },
    [dismissedStorageKey]
  );

  const optimisticDismissNotification = useCallback(
    (entry: any) => {
      bumpLastSeenFromEntry(entry);
      setLiveStarts((prev) => filterOutNotificationEntry(prev, entry));
      setPostLikes((prev) => filterOutNotificationEntry(prev, entry));
      setPostComments((prev) => filterOutNotificationEntry(prev, entry));
      setAccepted((prev) => filterOutNotificationEntry(prev, entry));
      setDeclined((prev) => filterOutNotificationEntry(prev, entry));
      setPending((prev) => filterOutNotificationEntry(prev, entry));
      setNewFollows((prev) => filterOutNotificationEntry(prev, entry));

      const entryId = notificationEntryId(entry);
      if (entryId && entryId !== "rental-cart-pending") void persistDismissedId(entryId);

      if (entry?.isLocal) {
        const id = String(entry.id);
        void (async () => {
          if (entry.type === "post_like" || entry.type === "post_tag" || entry.type === "post_comment" || entry.type === "comment_reply") {
            await markLocalEngagementRead(id);
            return;
          }
          await markLocalAcceptedSeen(id).catch(() => undefined);
          await markLocalDeclinedSeen(id).catch(() => undefined);
        })();
        return;
      }

      if (token && typeof entry.id === "number") {
        void markSocialNotificationRead(token, Number(entry.id)).catch(() => {});
      }
    },
    [
      bumpLastSeenFromEntry,
      filterOutNotificationEntry,
      notificationEntryId,
      persistDismissedId,
      token
    ]
  );

  const loadMessageUnread = useCallback(async () => {
    if (!token) {
      setMessageUnreadCount(0);
      return;
    }
    try {
      const threads = await fetchMessageThreads(token);
      // Match inbox UI: only count explicit unreadCount > 0 (no last-sender heuristic).
      const remoteMessageUnread = (threads.threads || []).reduce((sum, t) => {
        const unreadCount = Math.max(0, Number(t.unreadCount || 0));
        return Number.isFinite(unreadCount) ? sum + unreadCount : sum;
      }, 0);
      setMessageUnreadCount(remoteMessageUnread);
    } catch {
      /* keep previous badge */
    }
  }, [token]);

  const syncMessageUnreadFromThreads = useCallback((threads: Array<{ unreadCount?: number | null }>) => {
    const next = (threads || []).reduce((sum, t) => {
      const unreadCount = Math.max(0, Number(t.unreadCount || 0));
      return Number.isFinite(unreadCount) ? sum + unreadCount : sum;
    }, 0);
    setMessageUnreadCount(next);
  }, []);

  const loadNotifications = useCallback(async (opts?: { enrich?: boolean }) => {
    if (!user?.fullName) return;
    const enrich = opts?.enrich === true;

    const snap = await fetchNotificationFeedSnapshot({
      token,
      userFullName: user.fullName,
      userEmail: user.email,
      userId: user.id
    });
    const mergedPending = filterDismissedNotifications(snap.pending);
    setPending(mergedPending);
    setAccepted((prev) => filterDismissedNotifications(mergeNotificationEntries(prev, snap.accepted)));
    setDeclined((prev) => filterDismissedNotifications(mergeNotificationEntries(prev, snap.declined)));
    setNewFollows((prev) => filterDismissedNotifications(mergeNotificationEntries(prev, snap.newFollows || [])));
    setPostLikes((prev) => filterDismissedNotifications(mergeNotificationEntries(prev, snap.postLikes)));
    setPostComments((prev) => filterDismissedNotifications(mergeNotificationEntries(prev, snap.postComments)));
    setLiveStarts((prev) =>
      filterDismissedNotifications(
        mergeNotificationEntries(prev, [...(snap.liveStarts || []), ...(snap.weatherAlerts || [])])
      )
    );
    const remoteUnread = Math.max(0, Number(snap.unreadCount || 0));
    if (sheetOpenRef.current) {
      setServerUnreadCount(0);
      void persistLastSeenMs(
        seenWatermarkMs(
          flattenNotificationFeedSnapshot({
            pending: mergedPending,
            accepted: snap.accepted,
            declined: snap.declined,
            newFollows: snap.newFollows || [],
            postLikes: snap.postLikes,
            postComments: snap.postComments,
            liveStarts: snap.liveStarts,
            weatherAlerts: snap.weatherAlerts || [],
            unreadCount: remoteUnread
          })
        )
      );
    } else {
      setServerUnreadCount(remoteUnread);
    }

    // Heavy enrichment only when the sheet is open — keep login/home feed free.
    if (!enrich) return;

    const fbQueue = followBackQueueRef.current;
    const nameSet = new Set<string>();
    for (const n of mergedPending) {
      const nm = String(n.actorName || "").trim();
      if (nm) nameSet.add(nm);
    }
    for (const n of fbQueue) {
      const nm = String(n.actorName || "").trim();
      if (nm) nameSet.add(nm);
    }
    const remoteNewFollows = filterDismissedNotifications(snap.newFollows || []);
    for (const n of remoteNewFollows) {
      const nm = String(n.actorName || "").trim();
      if (nm) nameSet.add(nm);
    }
    const names = [...nameSet];
    const statusEntries = [...mergedPending, ...fbQueue, ...remoteNewFollows];
    const actorIds = [
      ...new Set(statusEntries.map((n) => Number(n.actorId)).filter((id) => Number.isFinite(id) && id > 0))
    ];
    if ((names.length || actorIds.length) && (user?.fullName || token)) {
      const [localMap, remoteData] = await Promise.all([
        user?.fullName && names.length
          ? getLocalRelationshipMapByNames({ name: user.fullName, key: user.email || String(user.id || "") }, names)
          : Promise.resolve({} as Record<string, { viewerStatus?: string }>),
        token && actorIds.length
          ? fetchRelationships(token, actorIds).catch(() => ({ relationships: {} as Record<number, { viewerStatus: string }> }))
          : Promise.resolve({ relationships: {} as Record<number, { viewerStatus: string }> })
      ]);
      const remoteRel = remoteData.relationships || {};
      const next: Record<string, "none" | "pending" | "accepted"> = {};
      for (const n of statusEntries) {
        const key = n.actorId ? `id:${n.actorId}` : `name:${String(n.actorName || "").toLowerCase()}`;
        const nm = String(n.actorName || "").toLowerCase();
        let st: "none" | "pending" | "accepted" = (localMap[nm]?.viewerStatus as "none" | "pending" | "accepted") || "none";
        if (n.actorId && remoteRel[Number(n.actorId)]?.viewerStatus) {
          const rs = String(remoteRel[Number(n.actorId)].viewerStatus) as "none" | "pending" | "accepted";
          if (rs === "accepted" || rs === "pending") st = rs;
        }
        next[key] = st;
      }
      setFollowBackStatusByKey((prev) => ({ ...prev, ...next }));
    }

    const actorStoryIds = [
      ...new Set(
        [...mergedPending, ...fbQueue, ...remoteNewFollows, ...(snap.postLikes || []), ...(snap.postComments || [])]
          .map((n) => Number(n.actorId))
          .filter((id) => Number.isFinite(id) && id > 0)
      )
    ].slice(0, 80);
    if (token && actorStoryIds.length) {
      void fetchActiveHomeStories(token, actorStoryIds)
        .then((data) => {
          publishActiveStories(data.stories || []);
        })
        .catch(() => {});
    }
  }, [filterDismissedNotifications, mergeNotificationEntries, persistLastSeenMs, token, user?.email, user?.fullName, user?.id]);

  useEffect(() => {
    if (!appIsActive || !dismissedReady) return;
    let cancelled = false;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    const task = InteractionManager.runAfterInteractions(() => {
      delayTimer = setTimeout(() => {
        if (!cancelled) void loadNotifications({ enrich: false });
      }, 2000);
    });
    return () => {
      cancelled = true;
      task.cancel?.();
      if (delayTimer) clearTimeout(delayTimer);
    };
  }, [appIsActive, dismissedReady, loadNotifications]);

  useEffect(() => {
    if (!appIsActive || !dismissedReady) return;
    const timer = setInterval(() => {
      void loadNotifications({ enrich: sheetOpen });
    }, sheetOpen ? 45_000 : 120_000);
    return () => clearInterval(timer);
  }, [appIsActive, dismissedReady, loadNotifications, sheetOpen]);

  useEffect(() => {
    if (!appIsActive) return;
    let cancelled = false;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    const task = InteractionManager.runAfterInteractions(() => {
      delayTimer = setTimeout(() => {
        if (!cancelled) void loadMessageUnread();
      }, 2500);
    });
    const timer = setInterval(() => {
      void loadMessageUnread();
    }, 90_000);
    return () => {
      cancelled = true;
      task.cancel?.();
      if (delayTimer) clearTimeout(delayTimer);
      clearInterval(timer);
    };
  }, [appIsActive, loadMessageUnread]);

  useEffect(() => {
    const unsubRead = onDirectRead(() => {
      void loadMessageUnread();
    });
    const unsubThread = onDirectThreadUpdate(() => {
      void loadMessageUnread();
    });
    return () => {
      unsubRead();
      unsubThread();
    };
  }, [loadMessageUnread]);

  useEffect(() => {
    let mounted = true;
    setDismissedReady(false);
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(dismissedStorageKey);
        if (!mounted) return;
        const parsed = raw ? JSON.parse(raw) : [];
        dismissedIdsRef.current = new Set(
          Array.isArray(parsed) ? parsed.map((id) => String(id)).filter(Boolean) : []
        );
      } catch {
        if (!mounted) return;
        dismissedIdsRef.current = new Set();
      } finally {
        if (mounted) setDismissedReady(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [dismissedStorageKey]);

  useEffect(() => {
    let mounted = true;
    setLastSeenReady(false);
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(notificationSeenKey);
        if (!mounted) return;
        const parsed = Number(raw || 0);
        if (Number.isFinite(parsed) && parsed > 0) {
          setLastSeenMs(parsed);
        } else {
          const now = Date.now();
          setLastSeenMs(now);
          await AsyncStorage.setItem(notificationSeenKey, String(now));
        }
      } catch {
        if (!mounted) return;
        const now = Date.now();
        setLastSeenMs(now);
      } finally {
        if (mounted) setLastSeenReady(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [notificationSeenKey]);

  const feedSnapshotRef = useRef({
    pending,
    accepted,
    declined,
    newFollows,
    postLikes,
    postComments,
    liveStarts,
    weatherAlerts: [] as any[]
  });
  feedSnapshotRef.current = {
    pending,
    accepted,
    declined,
    newFollows,
    postLikes,
    postComments,
    liveStarts,
    weatherAlerts: []
  };

  const activePayableBookings = useMemo(
    () =>
      rentalBookings.filter((b) => {
        const s = String(b.status || "").toLowerCase();
        if (s !== "reserved" && s !== "payment_pending") return false;
        const left = minutesLeft(b.reservationExpiresAt || b.paymentDueAt, bookingClock);
        return left == null || left > 0;
      }),
    [bookingClock, rentalBookings]
  );

  const notificationUnreadCount = useMemo(() => {
    if (sheetOpen) return 0;
    const unpaidAlerts = activePayableBookings.length + (cartPaymentLines.length > 0 ? 1 : 0);
    return Math.max(serverUnreadCount, unpaidAlerts);
  }, [activePayableBookings.length, cartPaymentLines.length, serverUnreadCount, sheetOpen]);

  const markPanelSeen = useCallback(async () => {
    setServerUnreadCount(0);
    const entries = flattenNotificationFeedSnapshot(feedSnapshotRef.current);
    await persistLastSeenMs(seenWatermarkMs(entries));
    if (!token) return;
    try {
      await markAllSocialNotificationsRead(token);
    } catch {
      // ignore
    }
  }, [persistLastSeenMs, token]);

  const refreshRentalBookings = useCallback(() => {
    if (!token) {
      setBookingStatuses({});
      setPaymentDueAt({});
      setRentalBookings([]);
      return;
    }
    setBookingClock(getServerNow());
    void fetchMyRentalBookings(token)
      .then(({ bookings }) => {
        setBookingClock(getServerNow());
        const list = bookings || [];
        const nextStatuses: Record<number, string> = {};
        const nextDue: Record<number, string | null> = {};
        for (const b of list) {
          const id = Number(b.id);
          if (!Number.isFinite(id) || id <= 0) continue;
          nextStatuses[id] = String(b.status || "").toLowerCase();
          nextDue[id] = b.reservationExpiresAt || b.paymentDueAt || null;
        }
        setBookingStatuses(nextStatuses);
        setPaymentDueAt(nextDue);
        setRentalBookings(list);
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    return onNotificationSync((payload) => {
      if (typeof payload.unreadCount === "number" && Number.isFinite(payload.unreadCount)) {
        setServerUnreadCount(sheetOpenRef.current ? 0 : Math.max(0, payload.unreadCount));
        void loadNotifications({ enrich: sheetOpenRef.current });
        refreshRentalBookings();
        return;
      }
      if (payload.unreadDelta) {
        const delta = Number(payload.unreadDelta);
        if (Number.isFinite(delta)) {
          if (sheetOpenRef.current) {
            setServerUnreadCount(0);
            void markPanelSeen();
          } else {
            setServerUnreadCount((count) => Math.max(0, count + delta));
          }
        }
      }
      void loadNotifications({ enrich: sheetOpenRef.current });
      refreshRentalBookings();
    });
  }, [loadNotifications, markPanelSeen, refreshRentalBookings]);

  const openNotificationSheet = useCallback(() => {
    setFollowRequestsExpanded(false);
    setShowAllNotifications(false);
    // Paint the sheet immediately with whatever we already have — refresh after interactions.
    setSheetSuppressed(false);
    setFeedPlaybackSuspended(true);
    setSheetOpen(true);
    void markPanelSeen();
    InteractionManager.runAfterInteractions(() => {
      void loadNotifications({ enrich: true }).then(() => {
        void markPanelSeen();
      });
    });
  }, [loadNotifications, markPanelSeen]);

  const closeNotificationSheet = useCallback(() => {
    const entries = flattenNotificationFeedSnapshot(feedSnapshotRef.current);
    void persistLastSeenMs(seenWatermarkMs(entries));
    setFollowRequestsExpanded(false);
    setSheetSuppressed(false);
    setSheetOpen(false);
    setFeedPlaybackSuspended(false);
  }, [persistLastSeenMs]);

  useEffect(() => {
    registerNotificationSheetOpener(openNotificationSheet);
    registerNotificationSheetCloser(closeNotificationSheet);
    registerNotificationSheetSuppress(setSheetSuppressed);
    return () => {
      registerNotificationSheetOpener(null);
      registerNotificationSheetCloser(null);
      registerNotificationSheetSuppress(null);
    };
  }, [closeNotificationSheet, openNotificationSheet]);

  useEffect(() => {
    setNotificationSheetOpen(sheetOpen);
  }, [sheetOpen]);

  useEffect(() => {
    let active = true;
    void getRentalCart()
      .then((lines) => {
        if (active) setCartPaymentLines(lines);
      })
      .catch(() => {});
    const unsubCart = subscribeRentalCart((lines) => {
      setCartPaymentLines(lines);
      setCartUpdatedAt(new Date().toISOString());
    });
    return () => {
      active = false;
      unsubCart();
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setRentalBookings([]);
      return;
    }
    refreshRentalBookings();
  }, [appIsActive, refreshRentalBookings, token]);

  useEffect(() => {
    if (!sheetOpen || !token) return;
    refreshRentalBookings();
    const pollTimer = setInterval(refreshRentalBookings, 10_000);
    const clockTimer = setInterval(() => setBookingClock(getServerNow()), 15_000);
    return () => {
      clearInterval(pollTimer);
      clearInterval(clockTimer);
    };
  }, [refreshRentalBookings, sheetOpen, token]);

  useEffect(() => {
    registerNotificationSheetBackHandler(() => {
      if (followRequestsExpandedRef.current) {
        setFollowRequestsExpanded(false);
        return true;
      }
      closeNotificationSheet();
      return true;
    });
    return () => registerNotificationSheetBackHandler(null);
  }, [closeNotificationSheet]);

  const onRespond = async (entry: any, action: "accept" | "decline") => {
    if (action === "accept") {
      setPending((prev) => filterOutNotificationEntry(prev, entry));
    }
    if (entry?.isLocal) {
      await respondLocalFollowRequest(String(entry.id), action);
      void loadNotifications({ enrich: true });
      return;
    }
    if (token && entry?.followId) {
      await respondToFollowRequest(token, Number(entry.followId), action);
      void loadNotifications({ enrich: true });
    }
  };

  const queueFollowBackPrompt = useCallback((entry: any) => {
    const key = entry.actorId ? `id:${entry.actorId}` : `name:${String(entry.actorName || "").toLowerCase()}`;
    setFollowBackPromptByKey((prev) => ({ ...prev, [key]: true }));
    setFollowBackQueue((prev) => {
      if (prev.some((x) => (x.actorId ? `id:${x.actorId}` : `name:${String(x.actorName || "").toLowerCase()}`) === key)) {
        return prev;
      }
      return [{ ...entry, createdAt: entry.createdAt || new Date().toISOString() }, ...prev];
    });
  }, []);

  const handleAcceptFollowRequest = useCallback(
    (entry: any) => {
      const key = entry.actorId ? `id:${entry.actorId}` : `name:${String(entry.actorName || "").toLowerCase()}`;
      queueFollowBackPrompt(entry);
      void (async () => {
        await onRespond(entry, "accept");
        let viewerSt: "none" | "pending" | "accepted" = "none";
        if (token && entry.actorId && user?.fullName) {
          try {
            const data = await fetchRelationships(token, [Number(entry.actorId)]);
            const rs = data.relationships?.[Number(entry.actorId)]?.viewerStatus;
            if (rs === "accepted" || rs === "pending" || rs === "declined" || rs === "none") {
              viewerSt = rs === "declined" ? "none" : rs;
            }
          } catch {
            /* use local */
          }
        }
        if (viewerSt !== "accepted" && viewerSt !== "pending" && user?.fullName) {
          const lm = await getLocalRelationshipMapByNames(
            { name: user.fullName, key: user.email || String(user.id || "") },
            [String(entry.actorName || "")]
          );
          const ls = lm[String(entry.actorName || "").toLowerCase()]?.viewerStatus;
          if (ls === "accepted" || ls === "pending") viewerSt = ls;
        }
        setFollowBackStatusByKey((prev) => ({ ...prev, [key]: viewerSt }));
      })();
    },
    [onRespond, queueFollowBackPrompt, token, user?.email, user?.fullName, user?.id]
  );

  const onDismissFollowBack = useCallback((entry: any) => {
    const key = entry.actorId ? `id:${entry.actorId}` : `name:${String(entry.actorName || "").toLowerCase()}`;
    setFollowBackQueue((prev) =>
      prev.filter((x) => (x.actorId ? `id:${x.actorId}` : `name:${String(x.actorName || "").toLowerCase()}`) !== key)
    );
    setFollowBackPromptByKey((prev) => ({ ...prev, [key]: false }));
    optimisticDismissNotification(entry);
  }, [optimisticDismissNotification]);

  const onFollowBack = async (entry: any) => {
    const key = entry.actorId ? `id:${entry.actorId}` : `name:${String(entry.actorName || "").toLowerCase()}`;
    if (followBackStatusByKey[key] === "accepted" || followBackStatusByKey[key] === "pending") return;
    if (entry?.isLocal) {
      await sendLocalFollowRequestByIdentity(
        { name: user?.fullName || "Farmer", key: user?.email || String(user?.id || "") },
        { name: entry.actorName || "Farmer" }
      );
      setFollowBackStatusByKey((prev) => ({ ...prev, [key]: "pending" }));
      setFollowBackPromptByKey((prev) => ({ ...prev, [key]: false }));
      return;
    }
    if (token && entry?.actorId) {
      try {
        const res = await sendFollowRequest(token, Number(entry.actorId));
        const st = String(res?.follow?.status || "").toLowerCase();
        setFollowBackStatusByKey((prev) => ({
          ...prev,
          [key]: st === "accepted" ? "accepted" : "pending"
        }));
      } catch {
        setFollowBackStatusByKey((prev) => ({ ...prev, [key]: "pending" }));
      }
      setFollowBackPromptByKey((prev) => ({ ...prev, [key]: false }));
    }
  };

  const onOpenPostFromNotification = useCallback(
    (entry: any) => {
      const postId = Number(entry?.postId);
      if (!Number.isFinite(postId) || postId <= 0) return;
      bumpLastSeenFromEntry(entry);
      void (async () => {
        try {
          // Open the target reel immediately — do not wait for a full feed page (that was the lag).
          const { post } = await fetchHomePost(token ?? null, postId);
          suppressNotificationSheet(true);
          const returnOpts = { returnToNotifications: true as const };
          queueOpenSharedPostViewer(post, true, returnOpts);
          if (!hasSharedPostViewerListener()) {
            navigateToJoinLive();
          }
        } catch {
          // Post may have been removed.
        }
      })();
    },
    [bumpLastSeenFromEntry, token]
  );

  const onDismissNotification = (entry: any) => {
    optimisticDismissNotification(entry);
  };

  const resolveActorId = (entry: any): number | null => {
    const id = Number(entry?.actorId);
    return Number.isFinite(id) && id > 0 ? id : null;
  };

  const onRemoveFollowerFromNotif = useCallback(
    (entry: any) => {
      const actorId = resolveActorId(entry);
      const name = String(entry?.actorName || "this user").trim() || "this user";
      if (!token || !actorId) {
        Alert.alert(t("loginRequired") || "Login required", t("loginRequiredReport") || "Please sign in again.");
        return;
      }
      Alert.alert(
        t("removeFollowerConfirmTitle") || "Remove follower?",
        t("removeFollowerConfirmBody", { name }) || `Cropvibe won't tell ${name} they were removed.`,
        [
          { text: t("cancel") || "Cancel", style: "cancel" },
          {
            text: t("removeFollowerAction") || "Remove",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  await removeFollower(token, actorId);
                  optimisticDismissNotification(entry);
                } catch (e: unknown) {
                  Alert.alert(t("error") || "Error", e instanceof Error ? e.message : "Could not remove follower");
                }
              })();
            }
          }
        ]
      );
    },
    [optimisticDismissNotification, t, token]
  );

  const onBlockUserFromNotif = useCallback(
    (entry: any) => {
      const actorId = resolveActorId(entry);
      const name = String(entry?.actorName || "this user").trim() || "this user";
      if (!token || !actorId) {
        Alert.alert(t("loginRequired") || "Login required", t("loginRequiredReport") || "Please sign in again.");
        return;
      }
      Alert.alert(
        t("blockUserConfirmTitle", { name }) || `Block ${name}?`,
        t("blockUserConfirmBody", { name }) ||
          `They won't be able to find your profile or posts. Cropvibe won't tell them you blocked them.`,
        [
          { text: t("cancel") || "Cancel", style: "cancel" },
          {
            text: t("blockAccount") || "Block",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  await blockUser(token, actorId);
                  await rememberBlockedUser(
                    {
                      userId: actorId,
                      fullName: name,
                      username: null,
                      avatarUrl: entry?.actorAvatarUrl ?? null
                    },
                    user?.id
                  );
                  optimisticDismissNotification(entry);
                } catch (e: unknown) {
                  Alert.alert(t("error") || "Error", e instanceof Error ? e.message : "Could not block user");
                }
              })();
            }
          }
        ]
      );
    },
    [optimisticDismissNotification, t, token, user?.id]
  );

  const onSwipeActiveChange = useCallback((active: boolean) => {
    setListScrollEnabled(!active);
  }, []);

  const swipeRow = (key: string, actions: SwipeAction[], row: React.ReactNode) => (
    <SwipeActionsRow
      key={key}
      actions={actions}
      style={styles.swipeShell}
      onSwipeActiveChange={onSwipeActiveChange}
    >
      {row}
    </SwipeActionsRow>
  );

  const dismissibleRow = (key: string, onDelete: () => void, row: React.ReactNode) =>
    swipeRow(
      key,
      [
        {
          key: "delete",
          label: t("deleteConfirm") || "Delete",
          icon: "trash",
          backgroundColor: "#ed4956",
          onPress: onDelete
        }
      ],
      row
    );

  const followActionRow = (key: string, entry: any, _onDismiss: () => void, row: React.ReactNode) =>
    swipeRow(
      key,
      [
        {
          key: "remove",
          label: t("removeFollowerAction") || "Remove",
          icon: "person-remove",
          backgroundColor: "#525252",
          onPress: () => onRemoveFollowerFromNotif(entry)
        },
        {
          key: "block",
          label: t("blockAccount") || "Block",
          icon: "ban",
          backgroundColor: "#ed4956",
          onPress: () => onBlockUserFromNotif(entry)
        }
      ],
      row
    );

  const renderPostActivityNotification = (
    itemKey: string,
    entry: any,
    icon: "heart" | "chatbubble-ellipses" | "chatbubble",
    iconColor: string
  ) =>
    dismissibleRow(
      itemKey,
      () => onDismissNotification(entry),
      <Pressable style={styles.activityRow} onPress={() => onOpenPostFromNotification(entry)}>
        <View style={styles.activityMain}>
          <Ionicons name={icon} size={16} color={iconColor} />
          <Text style={styles.rowText}>{postActivityLabel(entry)}</Text>
        </View>
        <NotificationPostThumb
          postId={entry.postId}
          postThumbnailUrl={entry.postThumbnailUrl}
          postImageUrl={entry.postImageUrl}
          postVideoUrl={entry.postVideoUrl}
          postIsReel={entry.postIsReel}
          token={token}
        />
      </Pressable>
    );

  const onJoinLive = async (entry: any) => {
    const postId = Number(entry?.postId);
    if (!Number.isFinite(postId) || postId <= 0) return;
    if (String(entry?.postLiveStatus || "").toLowerCase() === "ended" || entry?.postLiveEndedAt) return;
    queueJoinLive(postId);
    closeNotificationSheet();
    navigateToJoinLive();
  };

  const onStartScheduledLiveFromNotif = (entry: any) => {
    let meta: { topic?: string; scheduleId?: number } = {};
    try {
      const parsed = JSON.parse(String(entry.commentExcerpt || ""));
      if (parsed && typeof parsed === "object") meta = parsed;
    } catch {
      meta = {};
    }
    const topic = String(meta.topic || "").trim();
    const scheduleId = Number(meta.scheduleId);
    queueOpenLiveCreate({
      liveTopic: topic || undefined,
      scheduledLiveId: Number.isFinite(scheduleId) && scheduleId > 0 ? scheduleId : undefined,
      autoStartLive: true
    });
    closeNotificationSheet();
    navigateToJoinLive();
  };

  const parseLiveNotifMeta = (n: any) => {
    let meta: { topic?: string; scheduledAt?: string; scheduleId?: number } = {};
    try {
      const parsed = JSON.parse(String(n.commentExcerpt || ""));
      if (parsed && typeof parsed === "object") meta = parsed;
    } catch {
      meta = {};
    }
    return meta;
  };

  const MAX_LIVE_DURATION_MS = 12 * 60 * 60 * 1000;

  const isLivePostEnded = (n: any) => {
    if (String(n?.postLiveStatus || "").toLowerCase() === "ended" || !!String(n?.postLiveEndedAt || "").trim()) {
      return true;
    }
    // Match backend/client max live age so abandoned streams don't keep a "Join live" CTA.
    const started = Date.parse(String(n?.createdAt || ""));
    if (Number.isFinite(started) && Date.now() - started > MAX_LIVE_DURATION_MS) {
      return true;
    }
    return false;
  };

  const postActivityLabel = (n: any) => {
    const kind = n.postIsReel ? t("postKindReel") : t("postKindPost");
    const ex = String(n.commentExcerpt || "").trim();
    const excerpt = ex ? `: "${ex}"` : "";
    if (n.type === "post_tag") {
      return `${String(n.actorName || "Someone")} tagged you in a ${kind}`;
    }
    if (n.type === "comment_reply") {
      return t("notifRepliedComment", { name: String(n.actorName || ""), excerpt });
    }
    if (n.type === "post_comment" || (n.isLocal && n.commentExcerpt)) {
      return t("notifCommentedOn", { name: String(n.actorName || ""), kind, excerpt });
    }
    return t("notifLikedYour", { name: String(n.actorName || ""), kind });
  };

  const readableProviderUpdate = (n: any) => {
    const raw = String(n?.commentExcerpt || "").trim();
    let status = "";
    if (raw.startsWith("{")) {
      try {
        const parsed = JSON.parse(raw) as { kind?: string; status?: string };
        if (parsed?.kind === "provider_kyc") status = String(parsed.status || "").toLowerCase();
      } catch {
        status = "";
      }
    }
    const note = raw.startsWith("{") ? "" : raw;
    const type = String(n?.type || "");
    if (type === "provider_kyc_approved" || status === "approved") {
      return note || "Admin approved your provider registration. You can add listings now.";
    }
    if (type === "provider_kyc_rejected" || status === "rejected") {
      return note || "Admin rejected your provider registration. You can review and submit again.";
    }
    if (type === "provider_kyc_submitted" || status === "submitted") {
      return note || "A provider submitted KYC and is waiting for review.";
    }
    return note || "Provider application update";
  };

  const extractRentalMessageText = useCallback((rawText: string) => {
    return parseRentalNotificationPayload(rawText).message;
  }, []);

  const paymentNoticeState = useCallback(
    (kind: string, n?: any) => {
      const k = String(kind || "").toLowerCase();
      if (k === "rental_cart_payment") {
        const hasCart = cartPaymentLines.length > 0;
        return {
          isPaymentDue: true,
          bookingId: null as number | null,
          canPay: hasCart,
          paymentExpired: false,
          paymentAlreadyComplete: false,
          paymentNoLongerDue: !hasCart,
          minsLeft: null as number | null
        };
      }
      const parsed = parseRentalNotificationPayload(String(n?.commentExcerpt || ""));
      const note = parsed.message.toLowerCase();
      const isPaymentDue = k === "rental_booking_payment_due" || note.includes("complete payment within");
      const rawId = Number(n?.bookingId);
      const bookingId = Number.isFinite(rawId) && rawId > 0 ? rawId : parsed.bookingId;
      if (!isPaymentDue) {
        return {
          isPaymentDue: false,
          bookingId,
          canPay: false,
          paymentExpired: false,
          paymentAlreadyComplete: false,
          paymentNoLongerDue: false,
          minsLeft: null as number | null
        };
      }
      const paymentStatus = bookingId ? String(bookingStatuses[bookingId] || "").toLowerCase() : "";
      const explicitDue = bookingId ? Date.parse(paymentDueAt[bookingId] || "") : NaN;
      const noticeTime = Date.parse(String(n?.createdAt || ""));
      const paymentDeadline = Number.isFinite(explicitDue)
        ? explicitDue
        : Number.isFinite(noticeTime)
          ? noticeTime + 30 * 60 * 1000
          : null;
      const isPayableStatus = paymentStatus === "payment_pending" || paymentStatus === "reserved";
      const paymentExpired =
        paymentStatus === "expired" ||
        (isPayableStatus && paymentDeadline != null && paymentDeadline <= bookingClock) ||
        (!paymentStatus && paymentDeadline != null && paymentDeadline <= bookingClock);
      const paymentAlreadyComplete = ["confirmed", "completed", "paid"].includes(paymentStatus);
      const paymentNoLongerDue =
        Boolean(paymentStatus) &&
        !isPayableStatus &&
        !paymentExpired &&
        !paymentAlreadyComplete;
      const canPay = !paymentExpired && !paymentAlreadyComplete && !paymentNoLongerDue;
      const minsLeft =
        paymentDeadline != null ? minutesLeft(new Date(paymentDeadline).toISOString(), bookingClock) : null;
      return {
        isPaymentDue: true,
        bookingId,
        canPay,
        paymentExpired,
        paymentAlreadyComplete,
        paymentNoLongerDue,
        minsLeft
      };
    },
    [bookingClock, bookingStatuses, cartPaymentLines.length, paymentDueAt]
  );

  const isRentalKind = useCallback((kind: string, n?: any) => {
    const k = String(kind || "").toLowerCase();
    const note = extractRentalMessageText(String(n?.commentExcerpt || ""));
    return (
      k === "rental_cart_payment" ||
      k.startsWith("rental_") ||
      k.includes("listing") ||
      k.includes("booking") ||
      /listing (submitted|approved|unpublished)|new booking|booking (approved|declined|requested|confirmed)|complete payment within|was sent for approval/i.test(
        note
      )
    );
  }, [extractRentalMessageText]);

  const isSystemAlertKind = useCallback(
    (kind: string, n?: any) => {
      const k = String(kind || "").toLowerCase();
      return (
        k === "weather_alert" ||
        k === "provider_kyc_approved" ||
        k === "provider_kyc_rejected" ||
        k === "provider_kyc_submitted" ||
        String(n?.commentExcerpt || "").includes("provider_kyc") ||
        isRentalKind(k, n)
      );
    },
    [isRentalKind]
  );

  const extractBookingTitleFromNote = useCallback((rawText: string) => {
    const clean = String(rawText || "").trim();
    if (!clean) return undefined;
    const stripped = clean.replace(
      /^(new booking request|new booking|booking requested|booking approved|booking confirmed|booking declined|payment required)\.\s*/i,
      ""
    );
    const forMatch = stripped.match(/^(?:your (?:booking )?request for\s+)?(.+?)\s+(?:requested for|was booked for|is approved|is paid and confirmed|is confirmed for|was approved|was declined|on \d)/i);
    const title = (forMatch?.[1] || "").trim();
    return title.length >= 2 ? title : undefined;
  }, []);

  const rentalTargetForNotification = useCallback(
    (
      kind: string,
      n: any
    ):
      | { root: "ProviderMain"; screen: "Listing" }
      | {
          root: "ProviderMain";
          screen: "Rental";
          params: {
            initialTab: "bookings";
            bookingStatus: "All" | "Pending" | "Confirmed" | "Completed" | "Cancelled";
            focusBookingTitle?: string;
            navNonce: number;
          };
        }
      | {
          root: "Main";
          screen: "Search";
          params: { focusBookings: true; focusTitle?: string; navNonce: number };
        } => {
      const k = String(kind || "").toLowerCase();
      const noteRaw = extractRentalMessageText(String(n?.commentExcerpt || ""));
      const note = noteRaw.toLowerCase();
      if (
        k.startsWith("rental_listing_") ||
        note.includes("was sent for approval") ||
        note.includes("listing approved") ||
        note.includes("listing unpublished")
      ) {
        return { root: "ProviderMain", screen: "Listing" };
      }
      const focusTitle = extractBookingTitleFromNote(noteRaw);
      if (
        k === "rental_booking_created" ||
        note.includes("new booking") ||
        note.includes("approve or reject in provider bookings") ||
        note.includes("paid and confirmed") ||
        note.includes("was booked")
      ) {
        const bookingStatus: "Pending" | "Confirmed" | "Cancelled" =
          note.includes("paid and confirmed") || k === "rental_booking_confirmed"
            ? "Confirmed"
            : note.includes("declined") || note.includes("rejected") || k === "rental_booking_rejected"
              ? "Cancelled"
              : "Pending";
        return {
          root: "ProviderMain",
          screen: "Rental",
          params: {
            initialTab: "bookings",
            bookingStatus,
            focusBookingTitle: focusTitle,
            navNonce: Date.now()
          }
        };
      }
      return {
        root: "Main",
        screen: "Search",
        params: {
          focusBookings: true,
          focusTitle,
          navNonce: Date.now()
        }
      };
    },
    [extractBookingTitleFromNote]
  );

  const liveStartLabel = (n: any) => {
    const type = String(n?.type || "");
    const note = extractRentalMessageText(String(n.commentExcerpt || ""));
    if (type === "rental_cart_payment") {
      return note || "Complete your rental payment in Cart to confirm your selected time slot.";
    }
    const payState = paymentNoticeState(type, n);
    if (payState.isPaymentDue) {
      if (payState.paymentExpired) {
        return "Payment window ended. This slot reservation has expired.";
      }
      if (payState.paymentAlreadyComplete) {
        return "Payment received. This booking is confirmed.";
      }
      if (payState.paymentNoLongerDue) {
        return "This booking is no longer awaiting payment. Check its latest status in Rentals.";
      }
      const base = note || "Your booking was approved. Complete payment within 30 minutes to confirm.";
      return payState.minsLeft != null ? `${base} (${payState.minsLeft} min left)` : base;
    }
    if (isRentalKind(type, n)) {
      return note || "Rental update";
    }
    if (
      n.type === "provider_kyc_approved" ||
      n.type === "provider_kyc_rejected" ||
      n.type === "provider_kyc_submitted" ||
      String(n.commentExcerpt || "").includes("provider_kyc")
    ) {
      return readableProviderUpdate(n);
    }
    if (n.type === "weather_alert") {
      const raw = String(n.commentExcerpt || "").trim();
      return raw.startsWith("{") ? "Weather alert" : raw || "Weather alert";
    }
    const meta = parseLiveNotifMeta(n);
    const name = String(n.actorName || "Someone");
    const topic = meta.topic ? `: ${meta.topic}` : "";
    if (n.type === "live_host_reminder") {
      return meta.topic
        ? `It's time to start your live${topic}`
        : "It's time to start your scheduled live";
    }
    if (n.type === "live_scheduled") {
      const when = meta.scheduledAt ? new Date(meta.scheduledAt).toLocaleString() : "soon";
      return `${name} scheduled a live${topic} at ${when}`;
    }
    if (n.type === "live_reminder") {
      return `${name} is going live in 10 minutes${topic}`;
    }
    if (n.type === "live_start" && isLivePostEnded(n)) {
      return `${name} — ${t("liveEndedBadge")}`;
    }
    return `${name} started live`;
  };

  const toMillis = (value: any) => {
    const ts = Date.parse(String(value || ""));
    return Number.isFinite(ts) ? ts : 0;
  };

  const notificationItems = useMemo(() => {
    const items: Array<{ kind: string; createdAt: string; entry: any; key: string }> = [];
    if (cartPaymentLines.length > 0) {
      const total = cartPaymentLines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
      const first = cartPaymentLines[0];
      const slotBits = [
        first?.date ? isoToDisplayDate(first.date) : "",
        first?.startTime ? (first.endTime ? `${first.startTime} - ${first.endTime}` : first.startTime) : ""
      ]
        .filter(Boolean)
        .join(" · ");
      const cartMsg =
        cartPaymentLines.length === 1
          ? `Complete payment for ${first.title}${slotBits ? ` (${slotBits})` : ""} · ₹${Math.round(total).toLocaleString("en-IN")}.`
          : `Complete payment for ${cartPaymentLines.length} rental items in checkout · ₹${Math.round(total).toLocaleString("en-IN")}.`;
      items.push({
        kind: "rental_cart_payment",
        createdAt: cartUpdatedAt,
        key: "rental-cart-pending",
        entry: {
          id: "rental-cart-pending",
          type: "rental_cart_payment",
          isLocal: true,
          createdAt: cartUpdatedAt,
          commentExcerpt: cartMsg
        }
      });
    }
    const existingPaymentDueBookingIds = new Set<number>();
    for (const n of liveStarts) {
      const parsed = parseRentalNotificationPayload(String(n?.commentExcerpt || ""));
      if (parsed.bookingId) existingPaymentDueBookingIds.add(parsed.bookingId);
    }
    for (const b of activePayableBookings) {
      const bId = Number(b.id);
      if (!Number.isFinite(bId) || bId <= 0 || existingPaymentDueBookingIds.has(bId)) continue;
      const slotBits = [
        b.date ? isoToDisplayDate(b.date) : "",
        b.time || ""
      ]
        .filter(Boolean)
        .join(" · ");
      const message = `Payment due for ${b.title}${slotBits ? ` (${slotBits})` : ""}. Tap Pay now to confirm.`;
      const createdAt = b.createdAt || cartUpdatedAt;
      items.push({
        kind: "rental_booking_payment_due",
        createdAt,
        key: `rental-due-${bId}`,
        entry: {
          id: `rental-due-${bId}`,
          type: "rental_booking_payment_due",
          isLocal: true,
          bookingId: bId,
          createdAt,
          commentExcerpt: JSON.stringify({ kind: "rental_booking", bookingId: bId, message })
        }
      });
    }
    for (const n of pending) items.push({ kind: "pending", createdAt: n.createdAt || "", entry: n, key: `pending-${String(n.id)}` });
    for (const n of followBackQueue) {
      const key = n.actorId ? `id:${n.actorId}` : `name:${String(n.actorName || "").toLowerCase()}`;
      items.push({ kind: "follow_back", createdAt: n.createdAt || "", entry: n, key: `fb-${key}` });
    }
    for (const n of newFollows) {
      const key = n.actorId ? `id:${n.actorId}` : `name:${String(n.actorName || "").toLowerCase()}`;
      if (items.some((item) => item.key === `fb-${key}` || item.key === `nf-${key}`)) continue;
      items.push({ kind: "new_follow", createdAt: n.createdAt || "", entry: n, key: `nf-${key}` });
    }
    for (const n of accepted) items.push({ kind: "accepted", createdAt: n.createdAt || "", entry: n, key: `accepted-${String(n.id)}` });
    for (const n of declined) items.push({ kind: "declined", createdAt: n.createdAt || "", entry: n, key: `declined-${String(n.id)}` });
    for (const n of liveStarts) {
      const kind = String(n.type || "live_start");
      items.push({ kind, createdAt: n.createdAt || "", entry: n, key: `live-${kind}-${String(n.id)}` });
    }
    for (const n of postLikes) {
      const kind = n.type === "post_tag" ? "post_tag" : "post_like";
      items.push({
        kind,
        createdAt: n.createdAt || "",
        entry: n,
        key: `${kind}-${n.isLocal ? n.id : `r-${n.id}`}`
      });
    }
    for (const n of postComments) {
      const kind = n.type === "comment_reply" ? "comment_reply" : "post_comment";
      items.push({ kind, createdAt: n.createdAt || "", entry: n, key: `cmt-${n.isLocal ? n.id : `r-${n.id}`}` });
    }
    items.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
    return items;
  }, [accepted, activePayableBookings, cartPaymentLines, cartUpdatedAt, declined, followBackQueue, liveStarts, newFollows, pending, postComments, postLikes]);

  const pendingRequestItems = useMemo(
    () => notificationItems.filter((item) => item.kind === "pending"),
    [notificationItems]
  );

  useEffect(() => {
    if (pendingRequestItems.length === 0) {
      setFollowRequestsExpanded(false);
    }
  }, [pendingRequestItems.length]);

  const filteredDatedItems = useMemo(() => {
    const dated = notificationItems.filter((item) => item.kind !== "pending");
    if (notifFilter === "bookings") {
      return dated.filter((item) => isSystemAlertKind(item.kind, item.entry) || item.kind.startsWith("live"));
    }
    if (notifFilter === "social") {
      return dated.filter((item) => !isSystemAlertKind(item.kind, item.entry) && !item.kind.startsWith("live"));
    }
    return dated;
  }, [isSystemAlertKind, notifFilter, notificationItems]);

  const visibleDatedItems = useMemo(
    () => (showAllNotifications ? filteredDatedItems : filteredDatedItems.slice(0, 15)),
    [filteredDatedItems, showAllNotifications]
  );

  const notificationSections = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfYesterday = startOfToday.getTime() - 24 * 60 * 60 * 1000;

    const grouped = new Map<string, Array<{ kind: string; createdAt: string; entry: any; key: string }>>();
    for (const item of visibleDatedItems) {
      const createdMs = toMillis(item.createdAt);
      const label =
        createdMs >= startOfToday.getTime()
          ? "Today"
          : createdMs >= startOfYesterday
            ? "Yesterday"
            : "Earlier";
      const list = grouped.get(label) || [];
      list.push(item);
      grouped.set(label, list);
    }

    const order = ["Today", "Yesterday", "Earlier"];
    return order
      .map((label) => ({ label, items: grouped.get(label) || [] }))
      .filter((section) => section.items.length > 0);
  }, [visibleDatedItems]);

  const relativeTimeLabel = useCallback((createdAt: string) => {
    const createdMs = Date.parse(String(createdAt || ""));
    if (!Number.isFinite(createdMs)) return "";
    const diffMs = Math.max(0, Date.now() - createdMs);
    const hours = Math.floor(diffMs / (60 * 60 * 1000));
    if (hours < 1) {
      const mins = Math.floor(diffMs / (60 * 1000));
      return `${Math.max(1, mins)}m`;
    }
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    return `${Math.max(1, days)}d`;
  }, []);

  const actorAvatarUri = useCallback((entry: any): string | undefined => {
    const direct =
      entry?.actorAvatarUrl ??
      entry?.actor_avatar_url ??
      entry?.avatarUrl ??
      entry?.avatar_url ??
      entry?.profilePhotoUrl ??
      entry?.profile_photo_url ??
      entry?.profileImage ??
      entry?.actor?.avatarUrl ??
      entry?.actor?.avatar_url ??
      entry?.actor?.profileImageUrl ??
      entry?.actor?.profile_image_url ??
      entry?.actorProfileImageUrl ??
      entry?.actor_profile_image_url ??
      entry?.profileImageUrl;
    if (typeof direct === "string" && direct.trim()) return stripLegacyCloudinaryUrl(direct.trim()) || direct.trim();
    return undefined;
  }, []);

  const onOpenActorProfile = useCallback(
    (entry: any) => {
      const actorId = resolveActorId(entry);
      const actorName = String(entry?.actorName || "").trim() || "User";
      if (!actorId && !actorName) return;
      bumpLastSeenFromEntry(entry);
      closeNotificationSheet();
      InteractionManager.runAfterInteractions(() => {
        if (actorId && actorId === Number(user?.id)) {
          navigateToMyProfile();
          return;
        }
        navigateToPublicProfile({
          userId: actorId ?? undefined,
          userName: actorName,
          avatarUrl: actorAvatarUri(entry) ?? null
        });
      });
    },
    [actorAvatarUri, bumpLastSeenFromEntry, closeNotificationSheet, user?.id]
  );

  const actorDisplayName = useCallback((entry: any) => String(entry?.actorName || "User"), []);

  /** Bold actor name + normal remainder (i18n-safe via placeholder split). */
  const renderNamedMessage = useCallback(
    (
      entry: any,
      buildWithMarker: (nameMarker: string) => string,
      options?: { onPressRest?: () => void }
    ) => {
      const name = actorDisplayName(entry);
      const marker = "\u0001";
      const full = buildWithMarker(marker);
      const idx = full.indexOf(marker);
      const prefix = idx >= 0 ? full.slice(0, idx) : "";
      const suffix = idx >= 0 ? full.slice(idx + marker.length) : full;
      return (
        <Text style={styles.figMessageText}>
          {prefix ? (
            <Text style={styles.figActionText} onPress={options?.onPressRest} suppressHighlighting>
              {prefix}
            </Text>
          ) : null}
          <Text
            style={styles.figActorName}
            onPress={() => onOpenActorProfile(entry)}
            suppressHighlighting
          >
            {name}
          </Text>
          {suffix ? (
            <Text style={styles.figActionText} onPress={options?.onPressRest} suppressHighlighting>
              {suffix}
            </Text>
          ) : null}
        </Text>
      );
    },
    [actorDisplayName, onOpenActorProfile]
  );

  const notificationBadgeIcon = useCallback((kind: string): keyof typeof Ionicons.glyphMap => {
    if (kind === "post_comment" || kind === "comment_reply") return "chatbubble";
    if (kind === "post_tag") return "person";
    if (kind === "follow_back" || kind === "new_follow" || kind === "pending") return "person-add";
    if (kind === "accepted") return "checkmark";
    if (kind === "declined") return "close";
    if (kind === "weather_alert") return "rainy";
    if (kind === "provider_kyc_approved") return "checkmark";
    if (kind === "provider_kyc_rejected") return "close";
    if (kind === "provider_kyc_submitted") return "document-text";
    if (kind.startsWith("live")) return "radio";
    if (kind === "rental_cart_payment" || kind === "rental_booking_payment_due") return "card-outline";
    if (kind.startsWith("rental_") || kind.includes("listing") || kind.includes("booking")) return "construct";
    return "heart";
  }, []);

  const handleNotificationPress = useCallback(
    (item: { kind: string; entry: any }) => {
      const n = item.entry;
      const kind = String(item.kind || "");
      bumpLastSeenFromEntry(n);
      if (token && !n?.isLocal && typeof n?.id === "number") {
        void markSocialNotificationRead(token, Number(n.id)).catch(() => {});
      }
      if (kind === "post_like" || kind === "post_tag" || kind === "post_comment" || kind === "comment_reply") {
        const postId = Number(n?.postId);
        if (Number.isFinite(postId) && postId > 0) {
          onOpenPostFromNotification(n);
        } else {
          onOpenActorProfile(n);
        }
        return;
      }
      if (kind === "live_host_reminder") {
        onStartScheduledLiveFromNotif(n);
        return;
      }
      if (kind === "live_start" || kind === "live_scheduled" || kind === "live_reminder") {
        const postId = Number(n?.postId);
        if (kind === "live_start" && !isLivePostEnded(n) && Number.isFinite(postId) && postId > 0) {
          void onJoinLive(n);
          return;
        }
        if (Number.isFinite(postId) && postId > 0) {
          onOpenPostFromNotification(n);
          return;
        }
        closeNotificationSheet();
        navigateToJoinLive();
        return;
      }
      if (kind === "weather_alert") {
        closeNotificationSheet();
        navigateToWeather();
        return;
      }
      if (kind === "provider_kyc_approved") {
        closeNotificationSheet();
        if (navigationRef.isReady()) navigationRef.navigate("ProviderMain", { screen: "Overview" });
        return;
      }
      if (kind === "provider_kyc_rejected") {
        closeNotificationSheet();
        if (navigationRef.isReady()) navigationRef.navigate("ProviderOnboarding");
        return;
      }
      if (kind === "provider_kyc_submitted") {
        closeNotificationSheet();
        if (navigationRef.isReady()) navigationRef.navigate("Main", { screen: "Profile" });
        return;
      }
      if (kind === "rental_cart_payment") {
        closeNotificationSheet();
        navigateToRentalCart();
        return;
      }
      if (isRentalKind(kind, n)) {
        const payState = paymentNoticeState(kind, n);
        if (payState.isPaymentDue && payState.canPay && payState.bookingId) {
          closeNotificationSheet();
          navigateToRentalCart(undefined, payState.bookingId);
          return;
        }
        const target = rentalTargetForNotification(kind, n);
        closeNotificationSheet();
        if (navigationRef.isReady()) {
          if (target.root === "ProviderMain") {
            if (target.screen === "Rental") {
              navigationRef.navigate("ProviderMain", { screen: "Rental", params: target.params });
            } else {
              navigationRef.navigate("ProviderMain", { screen: "Listing" });
            }
          } else {
            navigationRef.navigate("Main", { screen: "Search", params: target.params });
          }
        }
        return;
      }
      onOpenActorProfile(n);
    },
    [
      bumpLastSeenFromEntry,
      closeNotificationSheet,
      isRentalKind,
      onOpenActorProfile,
      onOpenPostFromNotification,
      paymentNoticeState,
      rentalTargetForNotification,
      token
    ]
  );

  const value = useMemo<NotificationPanelContextValue>(
    () => ({
      sheetOpen,
      openNotificationSheet,
      closeNotificationSheet,
      notificationUnreadCount,
      messageUnreadCount,
      refreshMessageUnread: loadMessageUnread,
      syncMessageUnreadFromThreads
    }),
    [
      closeNotificationSheet,
      loadMessageUnread,
      messageUnreadCount,
      notificationUnreadCount,
      openNotificationSheet,
      sheetOpen,
      syncMessageUnreadFromThreads
    ]
  );

  return (
    <NotificationPanelContext.Provider value={value}>
      <View style={styles.root}>
        {children}
        {sheetOpen ? (
          <View
            style={[styles.portal, sheetSuppressed ? styles.portalSuppressed : null]}
            pointerEvents={sheetSuppressed ? "none" : "auto"}
          >
            <View style={styles.overlay}>
              <View
                style={[
                  styles.sheet,
                  {
                    paddingTop: topChromeInset + 4,
                    paddingBottom: Math.max(insets.bottom, 12)
                  }
                ]}
              >
            <View style={styles.sheetHeader}>
              <Pressable
                style={styles.headerBackBtn}
                onPress={() => {
                  if (followRequestsExpanded) {
                    setFollowRequestsExpanded(false);
                    return;
                  }
                  closeNotificationSheet();
                }}
              >
                <Ionicons name="chevron-back" size={22} color={APP_LIME} />
              </Pressable>
              <Text style={styles.sheetTitle}>{t("notifications")}</Text>
              <View style={styles.headerBackBtn} />
            </View>
            <View style={styles.filterRow}>
              {(
                [
                  { id: "all", label: `All (${notificationItems.length})` },
                  { id: "bookings", label: "Bookings & Alerts" },
                  { id: "social", label: "Social" }
                ] as const
              ).map((tab) => {
                const active = notifFilter === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    style={[styles.filterChip, active ? styles.filterChipActive : null]}
                    onPress={() => setNotifFilter(tab.id)}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.filterChipText, active ? styles.filterChipTextActive : null]}>
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <ScrollView
              contentContainerStyle={styles.sheetBody}
              scrollEnabled={listScrollEnabled}
              directionalLockEnabled
            >
              {notificationItems.length === 0 ? (
                <Text style={styles.emptyText}>{t("noNotifications")}</Text>
              ) : filteredDatedItems.length === 0 && pendingRequestItems.length === 0 ? (
                <Text style={styles.emptyText}>No notifications in this filter yet.</Text>
              ) : null}
              {pendingRequestItems.length > 0 && !followRequestsExpanded ? (
                <Pressable style={styles.followRequestSummaryCard} onPress={() => setFollowRequestsExpanded(true)}>
                  <View style={styles.followRequestSummaryIconWrap}>
                    <Ionicons name="person-add" size={22} color={APP_LIME} />
                  </View>
                  <View style={styles.followRequestSummaryTextWrap}>
                    <Text style={styles.followRequestSummaryTitle}>Follow Request</Text>
                    <Text style={styles.followRequestSummarySubtitle}>Approve Or Decline Request</Text>
                  </View>
                </Pressable>
              ) : null}
              {pendingRequestItems.length > 0 && followRequestsExpanded ? (
                <View style={styles.sectionCard}>
                  <Text style={styles.sectionTitle}>Follow Request</Text>
                  {pendingRequestItems.map((item, idx) => {
                    const n = item.entry;
                    const isLastRow = idx === pendingRequestItems.length - 1;
                    return (
                      <View key={item.key} style={[styles.figRow, !isLastRow ? styles.figRowDivider : null]}>
                        <View style={styles.figAvatarWrap}>
                          <StoryRingAvatar
                            uri={actorAvatarUri(n)}
                            name={actorDisplayName(n)}
                            userId={n.actorId}
                            userName={n.actorName}
                            size={42}
                            borderRadius={21}
                            fallbackBackgroundColor="#404040"
                            initialsColor="#f2f5f7"
                            disableStoryOpen
                            onPressFallback={() => onOpenActorProfile(n)}
                            accessibilityLabel={`Open ${actorDisplayName(n)} profile`}
                          />
                        </View>
                        <Pressable
                          style={[styles.figContentWrap, styles.figContentWrapExpanded]}
                          onPress={() => onOpenActorProfile(n)}
                        >
                          {renderNamedMessage(n, (m) => `${m} requested follow`)}
                        </Pressable>
                        <View style={styles.figRightWrap}>
                          <View style={styles.rowActionsHorizontal}>
                            <Pressable style={styles.declineBtnCompact} onPress={() => onRespond(n, "decline")}>
                              <Text style={styles.declineTextLime}>{t("decline")}</Text>
                            </Pressable>
                            <Pressable style={styles.acceptBtnCompact} onPress={() => handleAcceptFollowRequest(n)}>
                              <Text style={styles.acceptText}>Approve</Text>
                            </Pressable>
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {notificationSections.map((section) => (
                <View key={section.label} style={styles.sectionCard}>
                  <Text style={styles.sectionTitle}>{section.label}</Text>
                  {section.items.map((item, idx) => {
                    const n = item.entry;
                    const isLastRow = idx === section.items.length - 1;
                    const followKey =
                      n.actorId != null && Number(n.actorId) > 0
                        ? `id:${n.actorId}`
                        : `name:${String(n.actorName || "").toLowerCase()}`;
                    const followStatus =
                      item.kind === "follow_back" || item.kind === "new_follow"
                        ? followBackStatusByKey[followKey] || "none"
                        : "none";
                    const hideRightPaneForType =
                      item.kind === "accepted" ||
                      item.kind === "declined" ||
                      ((item.kind === "follow_back" || item.kind === "new_follow") && followStatus === "accepted");

                    const isSystemAlert = isSystemAlertKind(item.kind, n);
                    const isRental = isRentalKind(item.kind, n);
                    const rentalTarget = isRental ? rentalTargetForNotification(item.kind, n) : null;
                    const rentalPayState = isRental ? paymentNoticeState(item.kind, n) : null;
                    const rentalCtaLabel =
                      rentalPayState?.isPaymentDue
                        ? rentalPayState.canPay
                          ? "Pay now"
                          : rentalPayState.paymentExpired
                            ? "Expired"
                            : rentalPayState.paymentAlreadyComplete
                              ? "Confirmed"
                              : "Rentals"
                        : rentalTarget?.root === "ProviderMain"
                          ? rentalTarget.screen === "Listing"
                            ? "Listings"
                            : "Bookings"
                          : "Rentals";

                    const onPressThisRow = () => handleNotificationPress(item);

                    const rowInner = (
                      <View style={[styles.figRow, !isLastRow ? styles.figRowDivider : null]}>
                        {isSystemAlert ? (
                          <Pressable
                            style={[styles.figAvatarWrap, styles.systemAvatarWell]}
                            onPress={onPressThisRow}
                            accessibilityRole="button"
                          >
                            <Ionicons name={notificationBadgeIcon(item.kind)} size={20} color={APP_LIME} />
                          </Pressable>
                        ) : (
                          <View style={styles.figAvatarWrap}>
                            <StoryRingAvatar
                              uri={actorAvatarUri(n)}
                              name={actorDisplayName(n)}
                              userId={n.actorId}
                              userName={n.actorName}
                              size={42}
                              borderRadius={21}
                              fallbackBackgroundColor="#404040"
                              initialsColor="#f2f5f7"
                              disableStoryOpen
                              onPressFallback={() => onOpenActorProfile(n)}
                              accessibilityLabel={`Open ${actorDisplayName(n)} profile`}
                            />
                            <View style={styles.figBadge}>
                              <Ionicons name={notificationBadgeIcon(item.kind)} size={9} color="#1f2328" />
                            </View>
                          </View>
                        )}
                        <Pressable
                          style={[
                            styles.figContentWrap,
                            hideRightPaneForType ? styles.figContentWrapExpanded : null
                          ]}
                          onPress={onPressThisRow}
                          accessibilityRole="button"
                        >
                          {item.kind === "pending"
                            ? renderNamedMessage(n, (m) => t("notifFollowRequest", { name: m }), {
                                onPressRest: onPressThisRow
                              })
                            : item.kind === "follow_back" || item.kind === "new_follow"
                              ? renderNamedMessage(n, (m) => t("notifNowFollowing", { name: m }), {
                                  onPressRest: onPressThisRow
                                })
                              : item.kind === "accepted"
                                ? renderNamedMessage(n, (m) => t("notifAcceptedRequest", { name: m }), {
                                    onPressRest: onPressThisRow
                                  })
                                : item.kind === "declined"
                                  ? renderNamedMessage(n, (m) => t("notifDeclinedRequest", { name: m }), {
                                      onPressRest: onPressThisRow
                                    })
                                  : item.kind === "post_like" ||
                                      item.kind === "post_tag" ||
                                      item.kind === "post_comment" ||
                                      item.kind === "comment_reply"
                                    ? renderNamedMessage(
                                        n,
                                        (m) => {
                                          const kind = n.postIsReel ? t("postKindReel") : t("postKindPost");
                                          const ex = String(n.commentExcerpt || "").trim();
                                          const excerpt = ex ? `: "${ex}"` : "";
                                          if (n.type === "post_tag") {
                                            return `${m} tagged you in a ${kind}.`;
                                          }
                                          if (n.type === "comment_reply") {
                                            return t("notifRepliedComment", { name: m, excerpt });
                                          }
                                          if (n.type === "post_comment" || (n.isLocal && n.commentExcerpt)) {
                                            return t("notifCommentedOn", { name: m, kind, excerpt });
                                          }
                                          return t("notifLikedYour", { name: m, kind });
                                        },
                                        { onPressRest: onPressThisRow }
                                      )
                                    : item.kind === "provider_kyc_approved" ||
                                        item.kind === "provider_kyc_rejected" ||
                                        item.kind === "provider_kyc_submitted"
                                      ? <Text style={styles.figMessageText}>{readableProviderUpdate(n)}</Text>
                                      : isSystemAlert
                                        ? <Text style={styles.figMessageText}>{liveStartLabel(n)}</Text>
                                        : renderNamedMessage(n, (m) => liveStartLabel({ ...n, actorName: m }), {
                                            onPressRest: onPressThisRow
                                          })}
                          <Text style={styles.figTimeText}>{relativeTimeLabel(item.createdAt)}</Text>
                        </Pressable>
                        {!hideRightPaneForType ? (
                          <View style={[styles.figRightWrap, isRental ? styles.figRightWrapRental : styles.figRightWrapMedia]}>
                            {item.kind === "pending" ? (
                              <View style={styles.rowActions}>
                                <Pressable style={styles.acceptBtn} onPress={() => handleAcceptFollowRequest(n)}>
                                  <Text style={styles.acceptText}>{t("accept")}</Text>
                                </Pressable>
                                <Pressable style={styles.declineBtn} onPress={() => onRespond(n, "decline")}>
                                  <Text style={styles.declineText}>{t("decline")}</Text>
                                </Pressable>
                              </View>
                            ) : item.kind === "follow_back" || item.kind === "new_follow" ? (
                              followStatus === "pending" ? (
                                <View style={styles.requestedPill}>
                                  <Text style={styles.requestedText}>{t("requested")}</Text>
                                </View>
                              ) : (
                                <Pressable style={styles.followBackBtn} onPress={() => onFollowBack(n)}>
                                  <Text style={styles.followBackText}>{t("followBackCapital")}</Text>
                                </Pressable>
                              )
                            ) : item.kind === "live_host_reminder" ? (
                              <Pressable style={styles.joinLiveBtn} onPress={() => onStartScheduledLiveFromNotif(n)}>
                                <Text style={styles.joinLiveText}>{t("goLive")}</Text>
                              </Pressable>
                            ) : item.kind === "live_start" ||
                              item.kind === "live_scheduled" ||
                              item.kind === "live_reminder" ? (
                              (() => {
                                const postId = Number(n.postId);
                                const liveEnded = item.kind === "live_start" && isLivePostEnded(n);
                                const canJoin =
                                  item.kind === "live_start" && Number.isFinite(postId) && postId > 0 && !liveEnded;
                                if (canJoin) {
                                  return (
                                    <Pressable style={styles.joinLiveBtn} onPress={() => void onJoinLive(n)}>
                                      <Text style={styles.joinLiveText}>Join live</Text>
                                    </Pressable>
                                  );
                                }
                                if (liveEnded) {
                                  return (
                                    <Pressable style={styles.liveEndedBadge} onPress={onPressThisRow}>
                                      <Text style={styles.liveEndedBadgeText}>{t("liveEndedBadge")}</Text>
                                    </Pressable>
                                  );
                                }
                                const thumb = String(n.postThumbnailUrl || n.postImageUrl || n.thumbnailUrl || "").trim();
                                if (thumb) {
                                  return (
                                    <Pressable onPress={onPressThisRow}>
                                      <Image source={{ uri: thumb }} style={styles.figPostPlaceholder} />
                                    </Pressable>
                                  );
                                }
                                return (
                                  <Pressable
                                    style={[styles.figPostPlaceholder, styles.figLiveIconPlaceholder]}
                                    onPress={onPressThisRow}
                                  >
                                    <Ionicons
                                      name={item.kind === "live_scheduled" || item.kind === "live_reminder" ? "calendar" : "videocam"}
                                      size={18}
                                      color="#9ca3af"
                                    />
                                  </Pressable>
                                );
                              })()
                            ) : item.kind === "provider_kyc_approved" ? (
                              <Pressable style={styles.joinLiveBtn} onPress={onPressThisRow}>
                                <Text style={styles.joinLiveText}>Dashboard</Text>
                              </Pressable>
                            ) : item.kind === "provider_kyc_rejected" ? (
                              <Pressable style={styles.joinLiveBtn} onPress={onPressThisRow}>
                                <Text style={styles.joinLiveText}>Review</Text>
                              </Pressable>
                            ) : item.kind === "provider_kyc_submitted" ? (
                              <Pressable style={styles.joinLiveBtn} onPress={onPressThisRow}>
                                <Text style={styles.joinLiveText}>Profile</Text>
                              </Pressable>
                            ) : item.kind === "weather_alert" ? (
                              <Pressable style={styles.joinLiveBtn} onPress={onPressThisRow}>
                                <Text style={styles.joinLiveText}>Weather</Text>
                              </Pressable>
                            ) : item.kind === "post_like" ||
                              item.kind === "post_tag" ||
                              item.kind === "post_comment" ||
                              item.kind === "comment_reply" ? (
                              <NotificationPostThumb
                                postId={n.postId}
                                postThumbnailUrl={n.postThumbnailUrl}
                                postImageUrl={n.postImageUrl}
                                postVideoUrl={n.postVideoUrl}
                                postIsReel={n.postIsReel}
                                token={token}
                                onPress={onPressThisRow}
                              />
                            ) : isRental ? (
                              rentalPayState?.isPaymentDue && rentalPayState.paymentExpired ? (
                                <Pressable style={styles.liveEndedBadge} onPress={onPressThisRow}>
                                  <Text style={styles.liveEndedBadgeText}>{rentalCtaLabel}</Text>
                                </Pressable>
                              ) : (
                                <Pressable style={styles.joinLiveBtn} onPress={onPressThisRow}>
                                  <Text style={styles.joinLiveText}>{rentalCtaLabel}</Text>
                                </Pressable>
                              )
                            ) : (
                              <Pressable
                                style={[styles.figPostPlaceholder, styles.figLiveIconPlaceholder]}
                                onPress={onPressThisRow}
                              >
                                <Ionicons name="notifications-outline" size={18} color="#9ca3af" />
                              </Pressable>
                            )}
                          </View>
                        ) : null}
                      </View>
                    );

                    const rowCore = rowInner;

                    if (item.kind === "pending") {
                      return <View key={item.key}>{rowCore}</View>;
                    }
                    if (item.kind === "follow_back" || item.kind === "new_follow" || item.kind === "accepted") {
                      return followActionRow(
                        item.key,
                        n,
                        () => (item.kind === "follow_back" ? onDismissFollowBack(n) : onDismissNotification(n)),
                        rowCore
                      );
                    }
                    return dismissibleRow(item.key, () => onDismissNotification(n), rowCore);
                  })}
                </View>
              ))}
              {filteredDatedItems.length > 15 ? (
                <Pressable
                  style={styles.showAllBtn}
                  onPress={() => setShowAllNotifications((prev) => !prev)}
                  accessibilityRole="button"
                >
                  <Text style={styles.showAllText}>
                    {showAllNotifications
                      ? "Show less"
                      : `Show all (${filteredDatedItems.length})`}
                  </Text>
                  <Ionicons
                    name={showAllNotifications ? "chevron-up" : "chevron-down"}
                    size={16}
                    color={APP_LIME}
                  />
                </Pressable>
              ) : null}
            </ScrollView>
              </View>
            </View>
          </View>
        ) : null}
      </View>
    </NotificationPanelContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  /** Full-screen overlay — avoids Android Modal dialog enter animation (half-screen flash). */
  portal: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1000,
    elevation: 1000
  },
  portalSuppressed: {
    opacity: 0
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#262626"
  },
  sheet: {
    flex: 1,
    width: "100%",
    backgroundColor: "#262626",
    paddingHorizontal: 14,
    borderTopWidth: 0
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    paddingVertical: 4
  },
  headerBackBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  sheetTitle: { color: "#ffffff", fontWeight: "700", fontSize: 20, letterSpacing: 0.1, flex: 1, textAlign: "center" },
  sheetBody: { paddingTop: 10, gap: 14, paddingBottom: 22 },
  emptyText: { color: "#9ca8b1", fontWeight: "700" },
  followRequestSummaryCard: {
    borderRadius: 14,
    backgroundColor: "#303132",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 12,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  followRequestSummaryIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center"
  },
  followRequestSummaryTextWrap: { flex: 1, minWidth: 0 },
  followRequestSummaryTitle: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 20
  },
  followRequestSummarySubtitle: {
    marginTop: 2,
    color: "rgba(156,156,156,0.6)",
    fontSize: 12,
    lineHeight: 16
  },
  sectionCard: {
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#303132",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)"
  },
  sectionTitle: {
    color: APP_LIME,
    fontSize: 16,
    fontWeight: "700",
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  figRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 102,
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: "#303132"
  },
  figRowDivider: {
    borderTopWidth: 1,
    borderColor: "rgba(255,255,255,0.1)"
  },
  figAvatarWrap: {
    width: 46,
    height: 46,
    marginRight: 10,
    justifyContent: "center",
    alignItems: "center"
  },
  figBadge: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  figContentWrap: {
    flex: 1,
    minWidth: 0,
    paddingRight: 10
  },
  figContentWrapExpanded: {
    paddingRight: 0
  },
  figMessageText: {
    color: "#ffffff",
    fontWeight: "400",
    fontSize: 14,
    lineHeight: 20
  },
  figActorName: {
    color: "#ffffff",
    fontWeight: "800",
    fontSize: 14,
    lineHeight: 20
  },
  figActionText: {
    color: "#ffffff",
    fontWeight: "400",
    fontSize: 14,
    lineHeight: 20
  },
  figTimeText: {
    marginTop: 2,
    color: "rgba(156,153,156,0.8)",
    fontSize: 12,
    lineHeight: 18
  },
  figRightWrap: {
    minWidth: 160,
    minHeight: 78,
    alignItems: "flex-end",
    justifyContent: "center",
    flexShrink: 0
  },
  figRightWrapMedia: {
    minWidth: 72,
    width: 72
  },
  figRightWrapRental: {
    minWidth: 82
  },
  figPostPlaceholder: {
    width: 69,
    height: 90,
    borderRadius: 6,
    backgroundColor: "#4d4d4d"
  },
  figLiveIconPlaceholder: {
    alignItems: "center",
    justifyContent: "center"
  },
  row: { borderWidth: 1, borderColor: "#3a424c", borderRadius: 10, backgroundColor: "#252a30", padding: 10, gap: 8 },
  rowText: { color: "#eef4f8", fontWeight: "700", flex: 1 },
  rowActions: { flexDirection: "column", gap: 6 },
  rowActionsHorizontal: { flexDirection: "row", gap: 8, alignItems: "center" },
  acceptBtn: { backgroundColor: APP_LIME, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  acceptBtnCompact: { backgroundColor: APP_LIME, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 7, minWidth: 78, alignItems: "center" },
  acceptText: { color: "#1b1f23", fontWeight: "900", fontSize: 12 },
  declineBtn: { backgroundColor: "#323a44", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  declineBtnCompact: { backgroundColor: "#262626", borderRadius: 6, paddingHorizontal: 12, paddingVertical: 7, minWidth: 78, alignItems: "center" },
  declineText: { color: "#d8dde3", fontWeight: "800", fontSize: 12 },
  declineTextLime: { color: APP_LIME, fontWeight: "700", fontSize: 12, textTransform: "capitalize" },
  followBackBtn: { backgroundColor: APP_LIME, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  followBackText: { color: "#1b1f23", fontWeight: "900", fontSize: 12 },
  requestedPill: { backgroundColor: "#323a44", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  requestedText: { color: "#d8dde3", fontWeight: "800", fontSize: 12 },
  followingPill: { backgroundColor: APP_LIME, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  followingText: { color: "#1b1f23", fontWeight: "800", fontSize: 12 },
  acceptedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#3a424c",
    borderRadius: 10,
    backgroundColor: "#252a30",
    padding: 10
  },
  declinedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#3a424c",
    borderRadius: 10,
    backgroundColor: "#252a30",
    padding: 10
  },
  activityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#3a424c",
    borderRadius: 10,
    backgroundColor: "#252a30",
    padding: 10,
    minHeight: 76
  },
  activityMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0
  },
  liveStartRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#3a424c",
    borderRadius: 10,
    backgroundColor: "#252a30",
    padding: 10
  },
  liveStartMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  joinLiveBtn: { backgroundColor: APP_LIME, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  joinLiveText: { color: "#1b1f23", fontWeight: "900", fontSize: 12 },
  liveEndedBadge: {
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8
  },
  liveEndedBadgeText: { color: "rgba(255,255,255,0.5)", fontWeight: "800", fontSize: 12 },
  rowTextMuted: { color: "rgba(255,255,255,0.45)" }
  ,
  swipeShell: {
    borderRadius: 0
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 8,
    paddingBottom: 4
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "#303132",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)"
  },
  filterChipActive: {
    backgroundColor: APP_LIME,
    borderColor: APP_LIME
  },
  filterChipText: {
    color: "#d1d5db",
    fontSize: 12,
    fontWeight: "700"
  },
  filterChipTextActive: {
    color: "#1b1f23",
    fontWeight: "800"
  },
  systemAvatarWell: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.3)"
  },
  showAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: "#303132",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)"
  },
  showAllText: {
    color: APP_LIME,
    fontSize: 13,
    fontWeight: "700"
  }
});