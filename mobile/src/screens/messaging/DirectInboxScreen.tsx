import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTopChromeInset } from "../../theme/topChromeInset";
import { DeactivatedContentPlaceholder, DeactivatedChromeWrap, useIsAccountDeactivated } from "../../components/DeactivatedAccountGate";
import { useAuth } from "../../auth/AuthContext";
import { PresenceAvatar } from "../../components/PresenceAvatar";
import { SvgAssetIcon } from "../../components/SvgAssetIcon";
import { navigateToDirectChat } from "../../navigation/navigationRef";
import type { RootStackParamList } from "../../navigation/rootStackTypes";
import { useAndroidTabBackToHome } from "../../navigation/useAndroidScreenBack";
import { fetchMessageThreads, fetchUsers, type MessageThread, type UserSearchRecord } from "../../services/api";
import {
  isSocketChatConnected,
  onDirectRead,
  onDirectThreadUpdate,
  onSocketConnectionChange
} from "../../services/socketChat";
import { APP_LIME } from "../../theme/appColors";
import { useLanguage } from "../../localization/LanguageContext";
import { useNotificationPanel } from "../../context/NotificationPanelContext";
import { formatDmInboxPreview, formatDmThreadActivityLine } from "./dmMessageFormats";
import { NewMessageComposerModal } from "./NewMessageComposerModal";

const BG = "#121412";
const HEADER_BG = "#161916";
const SURFACE = "#1B1F1B";
const TEXT = "#f8fafc";
const MUTED = "#9ba6a0";
const BORDER = "rgba(255,255,255,0.08)";
const SEARCH_BG = "#1B1F1B";
const LIME = APP_LIME;

const SEARCH_ICON = require("../../../assets/bottom-icons/search.svg");

function formatShortRelativeTime(ts: number) {
  const diffMs = Date.now() - ts;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffMins < 1) return "now";
  if (diffMins < 60) return `${diffMins}m`;
  if (diffHours < 24) return `${diffHours}h`;
  if (diffDays < 7) return `${diffDays}d`;
  if (diffDays < 28) return `${Math.floor(diffDays / 7)}w`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function previewMessage(body: string, t: (key: string) => string) {
  return formatDmInboxPreview(body, t);
}

type InboxRow =
  | { key: string; kind: "header"; title: string }
  | { key: string; kind: "thread"; thread: MessageThread }
  | {
      key: string;
      kind: "person";
      person: { id: number; name: string; username?: string; avatarUrl?: string | null };
    }
  | { key: string; kind: "status"; text: string };

export function DirectInboxScreen() {
  const { t } = useLanguage();
  useAndroidTabBackToHome();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const topChromeInset = useTopChromeInset();
  const { user, token } = useAuth();
  const { refreshMessageUnread, syncMessageUnreadFromThreads } = useNotificationPanel();
  const isAccountDeactivated = useIsAccountDeactivated();
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<MessageThread[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [requestCount, setRequestCount] = useState(0);
  const [peopleHits, setPeopleHits] = useState<UserSearchRecord[]>([]);
  const [searchingPeople, setSearchingPeople] = useState(false);
  const [socketConnected, setSocketConnected] = useState(isSocketChatConnected());
  const [composerOpen, setComposerOpen] = useState(false);
  const [inboxFilter, setInboxFilter] = useState<"all" | "unread">("all");

  const displayName = user?.username || user?.fullName || "You";

  const primaryThreads = useMemo(
    () => threads.filter((thread) => !thread.isMessageRequest),
    [threads]
  );

  const unreadThreadsCount = useMemo(
    () => primaryThreads.filter((thread) => Number(thread.unreadCount || 0) > 0).length,
    [primaryThreads]
  );

  const load = useCallback(async () => {
    if (!token) {
      setThreads([]);
      setRequestCount(0);
      setThreadsLoading(false);
      syncMessageUnreadFromThreads([]);
      return;
    }
    setThreadsLoading(true);
    try {
      const list = await fetchMessageThreads(token);
      const next = list.threads || [];
      setThreads(next);
      setRequestCount(
        typeof list.requestCount === "number"
          ? list.requestCount
          : next.filter((row) => row.isMessageRequest).length
      );
      // Badge counts only primary inbox unread (requests live under Request).
      syncMessageUnreadFromThreads(next.filter((row) => !row.isMessageRequest));
    } catch {
      setThreads([]);
      setRequestCount(0);
    } finally {
      setThreadsLoading(false);
    }
  }, [syncMessageUnreadFromThreads, token]);

  useFocusEffect(
    useCallback(() => {
      void load();
      if (socketConnected) return;
      const timer = setInterval(() => {
        void load();
      }, 45_000);
      return () => clearInterval(timer);
    }, [load, socketConnected])
  );

  useEffect(() => {
    return onSocketConnectionChange(setSocketConnected);
  }, []);

  useEffect(() => {
    return onDirectThreadUpdate((update) => {
      setThreads((prev) => {
        const idx = prev.findIndex((thread) => thread.peerUserId === update.peerUserId);
        if (idx < 0) {
          void load();
          return prev;
        }
        const next = [...prev];
        const current = next[idx];
        const unreadDelta = Number(update.unreadDelta || 0);
        const nextUnread =
          typeof update.unreadCount === "number" && Number.isFinite(update.unreadCount)
            ? Math.max(0, update.unreadCount)
            : Math.max(0, Number(current.unreadCount || 0) + unreadDelta);
        const myId = Number(user?.id);
        next[idx] = {
          ...current,
          lastMessage: update.lastMessage,
          lastAt: update.lastAt,
          lastSenderId: update.lastSenderId,
          lastReceiverId: update.lastReceiverId,
          lastMessageIsRead:
            typeof update.lastMessageIsRead === "boolean"
              ? update.lastMessageIsRead
              : Number(update.lastSenderId) === myId
                ? false
                : current.lastMessageIsRead,
          unreadCount: nextUnread
        };
        next.sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime());
        syncMessageUnreadFromThreads(next.filter((row) => !row.isMessageRequest));
        return next;
      });
    });
  }, [load, syncMessageUnreadFromThreads, user?.id]);

  useEffect(() => {
    return onDirectRead((payload) => {
      if (payload?.selfRead && payload.peerUserId) {
        setThreads((prev) => {
          const next = prev.map((thread) =>
            thread.peerUserId === payload.peerUserId ? { ...thread, unreadCount: 0 } : thread
          );
          syncMessageUnreadFromThreads(next.filter((row) => !row.isMessageRequest));
          return next;
        });
      } else if (payload?.readerId && !payload.selfRead) {
        // Peer read my messages → update Sent → Seen under their name.
        const myId = Number(user?.id);
        setThreads((prev) =>
          prev.map((thread) =>
            thread.peerUserId === payload.readerId && Number(thread.lastSenderId) === myId
              ? { ...thread, lastMessageIsRead: true }
              : thread
          )
        );
      }
      void load();
      void refreshMessageUnread();
    });
  }, [load, refreshMessageUnread, syncMessageUnreadFromThreads, user?.id]);

  const trimmedQuery = query.trim();
  const needle = trimmedQuery.toLowerCase();

  useEffect(() => {
    if (!token || needle.length < 1) {
      setPeopleHits([]);
      setSearchingPeople(false);
      return;
    }
    let cancelled = false;
    setSearchingPeople(true);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetchUsers(token, { search: trimmedQuery, limit: 40 });
          if (cancelled) return;
          const me = Number(user?.id);
          setPeopleHits((res.users || []).filter((row) => Number(row.id) !== me));
        } catch {
          if (!cancelled) setPeopleHits([]);
        } finally {
          if (!cancelled) setSearchingPeople(false);
        }
      })();
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [needle, token, trimmedQuery, user?.id]);

  const matchingThreads = useMemo(() => {
    if (!needle) return primaryThreads;
    const hitIds = new Set(peopleHits.map((row) => Number(row.id)));
    return primaryThreads.filter((thread) => {
      const preview = previewMessage(thread.lastMessage, t).toLowerCase();
      const name = thread.peerName.toLowerCase();
      const handle = String(thread.peerUsername || "").toLowerCase();
      return (
        name.includes(needle) ||
        handle.includes(needle) ||
        preview.includes(needle) ||
        hitIds.has(Number(thread.peerUserId))
      );
    });
  }, [needle, peopleHits, primaryThreads, t]);

  const extraPeople = useMemo(() => {
    if (!needle) return [];
    const chatIds = new Set(threads.map((thread) => Number(thread.peerUserId)));
    return peopleHits.filter((row) => !chatIds.has(Number(row.id)));
  }, [needle, peopleHits, threads]);

  const inboxRows = useMemo((): InboxRow[] => {
    if (!needle) {
      const visible =
        inboxFilter === "unread"
          ? matchingThreads.filter((thread) => Number(thread.unreadCount || 0) > 0)
          : matchingThreads;
      return visible.map((thread) => ({
        key: `thread-${thread.peerUserId}`,
        kind: "thread" as const,
        thread
      }));
    }
    const rows: InboxRow[] = [];
    if (matchingThreads.length) {
      rows.push({ key: "header-chats", kind: "header", title: t("messagesTitle") });
      for (const thread of matchingThreads) {
        rows.push({ key: `thread-${thread.peerUserId}`, kind: "thread", thread });
      }
    }
    if (extraPeople.length) {
      rows.push({ key: "header-people", kind: "header", title: t("suggested") });
      for (const person of extraPeople) {
        rows.push({
          key: `person-${person.id}`,
          kind: "person",
          person: {
            id: person.id,
            name: person.fullName || person.username || "User",
            username: person.username || undefined,
            avatarUrl: person.avatarUrl
          }
        });
      }
    } else if (searchingPeople) {
      rows.push({ key: "status-search", kind: "status", text: t("searchPeople") });
    } else if (!matchingThreads.length) {
      rows.push({ key: "status-empty", kind: "status", text: t("noUsersFound") });
    }
    return rows;
  }, [extraPeople, inboxFilter, matchingThreads, needle, searchingPeople, t]);

  const openThread = (thread: MessageThread) => {
    navigateToDirectChat({
      peerUserId: thread.peerUserId,
      peerName: thread.peerName,
      peerKey: thread.peerEmail,
      peerUsername: thread.peerUsername || undefined,
      peerAvatarUrl: thread.peerAvatarUrl,
      isMessageRequest: Boolean(thread.isMessageRequest)
    });
  };

  const openPersonChat = (person: { id: number; name: string; username?: string; avatarUrl?: string | null }) => {
    navigateToDirectChat({
      peerUserId: person.id,
      peerName: person.name,
      peerUsername: person.username,
      peerAvatarUrl: person.avatarUrl
    });
  };

  const isThreadUnread = useCallback((thread: MessageThread) => Number(thread.unreadCount || 0) > 0, []);

  const listHeader = (
    <View style={styles.filterBarRow}>
      <Pressable
        style={[styles.filterPill, inboxFilter === "all" ? styles.filterPillActive : null]}
        onPress={() => setInboxFilter("all")}
      >
        <Text style={[styles.filterPillText, inboxFilter === "all" ? styles.filterPillTextActive : null]}>
          {t("messagesTitle")}
        </Text>
        <View style={[styles.filterCountBadge, inboxFilter === "all" ? styles.filterCountBadgeActive : null]}>
          <Text style={[styles.filterCountText, inboxFilter === "all" ? styles.filterCountTextActive : null]}>
            {primaryThreads.length}
          </Text>
        </View>
      </Pressable>

      <Pressable
        style={[styles.filterPill, inboxFilter === "unread" ? styles.filterPillActive : null]}
        onPress={() => setInboxFilter("unread")}
      >
        <Text style={[styles.filterPillText, inboxFilter === "unread" ? styles.filterPillTextActive : null]}>
          Unread
        </Text>
        {unreadThreadsCount > 0 ? (
          <View style={[styles.filterCountBadge, inboxFilter === "unread" ? styles.filterCountBadgeActive : styles.filterCountBadgeLime]}>
            <Text style={[styles.filterCountText, styles.filterCountTextActive]}>
              {unreadThreadsCount}
            </Text>
          </View>
        ) : null}
      </Pressable>

      {user?.isPrivate || requestCount > 0 ? (
        <Pressable
          hitSlop={8}
          accessibilityLabel="Message requests"
          onPress={() => navigation.navigate("MessageRequests")}
          style={styles.requestLinkWrap}
        >
          <Ionicons name="mail-unread-outline" size={14} color={LIME} />
          <Text style={styles.requestLink}>Requests</Text>
          {requestCount > 0 ? (
            <View style={styles.requestBadge}>
              <Text style={styles.requestBadgeText}>{requestCount > 99 ? "99+" : String(requestCount)}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <View style={[styles.root, { paddingTop: topChromeInset }]}>
      <DeactivatedChromeWrap>
      <View style={styles.headerShell}>
        <View style={styles.topBar}>
          <View style={styles.headerTitleGroup}>
            <View style={styles.headerChatEmblem}>
              <Ionicons name="chatbubble-ellipses" size={18} color={LIME} />
            </View>
            <View style={styles.headerTitleMeta}>
              <Text style={styles.usernameTitle} numberOfLines={1}>
                {displayName}
              </Text>
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                {unreadThreadsCount > 0 ? `${unreadThreadsCount} unread conversation${unreadThreadsCount === 1 ? "" : "s"}` : "CropVibe Direct"}
              </Text>
            </View>
          </View>
          <Pressable
            style={styles.newChatBtn}
            hitSlop={8}
            accessibilityLabel="New message"
            onPress={() => setComposerOpen(true)}
          >
            <Ionicons name="create-outline" size={20} color="#121412" />
          </Pressable>
        </View>

        <View style={styles.searchWrap}>
          <View style={styles.searchIconImage}>
            <SvgAssetIcon module={SEARCH_ICON} size={17} color={MUTED} fallbackName="search" />
          </View>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t("searchPeople")}
            placeholderTextColor={MUTED}
            style={styles.searchInput}
            autoCorrect={false}
            autoCapitalize="none"
            editable={!isAccountDeactivated}
          />
          {query ? (
            <Pressable hitSlop={8} onPress={() => setQuery("")} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={MUTED} />
            </Pressable>
          ) : null}
        </View>
      </View>
      </DeactivatedChromeWrap>

      {isAccountDeactivated ? (
        <DeactivatedContentPlaceholder featureLabel="chat" />
      ) : threadsLoading && !needle && primaryThreads.length === 0 ? (
        <View style={styles.emptyWrap}>
          {listHeader}
          <View style={styles.empty}>
            <ActivityIndicator color={LIME} size="large" />
          </View>
        </View>
      ) : !needle && primaryThreads.length === 0 ? (
        <View style={styles.emptyWrap}>
          {listHeader}
          <View style={styles.empty}>
            <View style={styles.emptyIconCircle}>
              <Ionicons name="chatbubbles" size={34} color={LIME} />
            </View>
            <Text style={styles.emptyTitle}>{t("noMessagesTitle")}</Text>
            <Text style={styles.emptySub}>{t("noMessagesSub")}</Text>
            <Pressable style={styles.emptyCtaBtn} onPress={() => setComposerOpen(true)}>
              <Ionicons name="add-circle-outline" size={18} color="#121412" />
              <Text style={styles.emptyCtaText}>{t("newMessage") || "Start a Chat"}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <FlatList
          data={inboxRows}
          keyExtractor={(item) => item.key}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.listContainer}
          ListHeaderComponent={needle ? null : listHeader}
          ListEmptyComponent={
            !needle && inboxFilter === "unread" ? (
              <View style={styles.emptyFiltered}>
                <Ionicons name="checkmark-done-circle-outline" size={36} color={LIME} />
                <Text style={styles.emptyFilteredTitle}>All caught up</Text>
                <Text style={styles.emptyFilteredSub}>No unread messages right now.</Text>
              </View>
            ) : null
          }
          renderItem={({ item }) => {
            if (item.kind === "header") {
              return (
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>{item.title}</Text>
                </View>
              );
            }
            if (item.kind === "status") {
              return (
                <View style={styles.searchStatus}>
                  {searchingPeople ? <ActivityIndicator color={LIME} /> : null}
                  <Text style={styles.searchStatusText}>{item.text}</Text>
                </View>
              );
            }
            if (item.kind === "person") {
              return (
                <Pressable style={styles.row} onPress={() => openPersonChat(item.person)}>
                  <PresenceAvatar
                    userId={item.person.id}
                    uri={item.person.avatarUrl}
                    name={item.person.name}
                    size={52}
                    borderRadius={26}
                    style={styles.avatar}
                  />
                  <View style={styles.rowBody}>
                    <Text style={styles.peerName} numberOfLines={1}>
                      {item.person.name}
                    </Text>
                    {item.person.username ? (
                      <Text style={styles.preview} numberOfLines={1}>
                        @{item.person.username.replace(/^@/, "")}
                      </Text>
                    ) : (
                      <Text style={styles.preview} numberOfLines={1}>
                        {t("newMessage")}
                      </Text>
                    )}
                  </View>
                  <View style={styles.personChatPill}>
                    <Text style={styles.personChatPillText}>Chat</Text>
                  </View>
                </Pressable>
              );
            }
            const preview = formatDmThreadActivityLine({
              lastMessage: item.thread.lastMessage,
              lastAt: item.thread.lastAt,
              lastSenderId: item.thread.lastSenderId,
              lastMessageIsRead: item.thread.lastMessageIsRead,
              viewerUserId: user?.id,
              t
            });
            const timeLabel = formatShortRelativeTime(new Date(item.thread.lastAt).getTime());
            const unread = isThreadUnread(item.thread);
            const unreadCount = Math.max(0, Number(item.thread.unreadCount || 0));
            const fromMe = Number(item.thread.lastSenderId) === Number(user?.id);
            return (
              <Pressable style={[styles.row, unread ? styles.rowUnread : null]} onPress={() => openThread(item.thread)}>
                <View style={[styles.avatarWrap, unread ? styles.avatarWrapUnread : null]}>
                  <PresenceAvatar
                    userId={item.thread.peerUserId}
                    uri={item.thread.peerAvatarUrl}
                    name={item.thread.peerName}
                    size={52}
                    borderRadius={26}
                    style={styles.avatar}
                  />
                </View>
                <View style={styles.rowBody}>
                  <View style={styles.rowTopLine}>
                    <Text style={[styles.peerName, unread ? styles.peerNameUnread : null]} numberOfLines={1}>
                      {item.thread.peerName}
                    </Text>
                    <Text style={[styles.rowTimeText, unread ? styles.rowTimeTextUnread : null]}>
                      {timeLabel}
                    </Text>
                  </View>
                  <View style={styles.previewRow}>
                    {fromMe ? (
                      <Ionicons
                        name={item.thread.lastMessageIsRead ? "checkmark-done" : "checkmark"}
                        size={15}
                        color={item.thread.lastMessageIsRead ? LIME : MUTED}
                        style={styles.previewTick}
                      />
                    ) : null}
                    <Text style={[styles.preview, unread ? styles.previewUnread : null]} numberOfLines={1}>
                      {preview}
                    </Text>
                    {unreadCount > 0 ? (
                      <View style={styles.unreadCountBadge}>
                        <Text style={styles.unreadCountText}>
                          {unreadCount > 99 ? "99+" : String(unreadCount)}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}
      <NewMessageComposerModal visible={composerOpen && !isAccountDeactivated} recentThreads={threads} onClose={() => setComposerOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },
  headerShell: {
    backgroundColor: HEADER_BG,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: BORDER,
    paddingBottom: 12
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 12
  },
  headerTitleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  headerChatEmblem: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.34)",
    alignItems: "center",
    justifyContent: "center"
  },
  headerTitleMeta: {
    flex: 1,
    minWidth: 0
  },
  usernameTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: LIME,
    letterSpacing: -0.2
  },
  headerSubtitle: {
    marginTop: 1,
    fontSize: 12,
    fontWeight: "600",
    color: MUTED
  },
  newChatBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: LIME,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: LIME,
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 }
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 16,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 16,
    backgroundColor: SEARCH_BG,
    borderWidth: 1,
    borderColor: BORDER
  },
  searchIconImage: { marginRight: 10 },
  searchInput: { flex: 1, fontSize: 15, color: TEXT, paddingVertical: 0 },
  filterBarRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 8
  },
  filterPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: BORDER
  },
  filterPillActive: {
    backgroundColor: LIME,
    borderColor: LIME
  },
  filterPillText: {
    fontSize: 13,
    fontWeight: "700",
    color: TEXT
  },
  filterPillTextActive: {
    color: "#121412",
    fontWeight: "800"
  },
  filterCountBadge: {
    minWidth: 20,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  filterCountBadgeActive: {
    backgroundColor: "rgba(18,20,18,0.16)"
  },
  filterCountBadgeLime: {
    backgroundColor: LIME
  },
  filterCountText: {
    fontSize: 11,
    fontWeight: "800",
    color: TEXT
  },
  filterCountTextActive: {
    color: "#121412"
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: TEXT
  },
  requestLinkWrap: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.3)"
  },
  requestLink: {
    fontSize: 13,
    fontWeight: "700",
    color: LIME
  },
  requestBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  requestBadgeText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#111"
  },
  searchStatus: {
    paddingHorizontal: 16,
    paddingVertical: 20,
    alignItems: "center",
    gap: 10
  },
  searchStatusText: {
    color: MUTED,
    fontSize: 14,
    textAlign: "center"
  },
  listContainer: {
    paddingBottom: 24
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BORDER,
    gap: 12,
    backgroundColor: SURFACE
  },
  rowUnread: {
    backgroundColor: "#19231B",
    borderColor: "rgba(201, 255, 53, 0.32)"
  },
  avatarWrap: {
    borderRadius: 28
  },
  avatarWrapUnread: {
    borderWidth: 2,
    borderColor: LIME,
    padding: 1
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26
  },
  rowBody: { flex: 1, minWidth: 0, gap: 5 },
  rowTopLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  peerName: { flex: 1, fontSize: 15, fontWeight: "700", color: TEXT },
  peerNameUnread: { fontWeight: "900", color: TEXT },
  rowTimeText: { fontSize: 12, fontWeight: "600", color: MUTED, flexShrink: 0 },
  rowTimeTextUnread: { color: LIME, fontWeight: "800" },
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0
  },
  previewTick: {
    flexShrink: 0
  },
  preview: {
    flex: 1,
    fontSize: 13,
    color: MUTED,
    fontWeight: "500"
  },
  previewUnread: {
    color: "#e6efe9",
    fontWeight: "700"
  },
  unreadCountBadge: {
    minWidth: 22,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: LIME,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0
  },
  unreadCountText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#121412"
  },
  personChatPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(201, 255, 53, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.3)"
  },
  personChatPillText: {
    fontSize: 12,
    fontWeight: "800",
    color: LIME
  },
  previewMeta: {
    color: MUTED,
    fontWeight: "400"
  },
  previewMetaUnread: {
    color: "#bdbdbd",
    fontWeight: "700"
  },
  emptyWrap: { flex: 1 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 40 },
  emptyIconCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.32)",
    alignItems: "center",
    justifyContent: "center"
  },
  emptyTitle: { marginTop: 16, fontSize: 18, fontWeight: "800", color: TEXT },
  emptySub: { marginTop: 8, fontSize: 14, color: MUTED, textAlign: "center", lineHeight: 20 },
  emptyCtaBtn: {
    marginTop: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    backgroundColor: LIME
  },
  emptyCtaText: {
    fontSize: 14,
    fontWeight: "800",
    color: "#121412"
  },
  emptyFiltered: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 48,
    paddingHorizontal: 32,
    gap: 8
  },
  emptyFilteredTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: TEXT
  },
  emptyFilteredSub: {
    fontSize: 13,
    color: MUTED,
    textAlign: "center"
  }
});
