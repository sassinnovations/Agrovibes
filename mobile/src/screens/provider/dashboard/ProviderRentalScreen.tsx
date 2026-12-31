import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  ImageSourcePropType,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { LinearGradient } from "expo-linear-gradient";
import { ProviderChromeHeader } from "./ProviderChrome";
import { formatProviderRate, providerCoverFor } from "./providerAssets";
import type { ProviderTabParamList } from "../../../navigation/ProviderAppNavigator";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../../theme/appColors";
import { useAuth } from "../../../auth/AuthContext";
import { fetchProviderBookings, decideProviderBooking, deleteProviderListing, updateProviderListing, resubmitListingProofs, type ListingProofRequirements } from "../../../services/api";
import { emptyProofDraft, ListingProofFields, proofGap, type ListingProofDraft } from "./ListingProofFields";
import { ProviderAvailabilityModal } from "./ProviderAvailabilityModal";
import {
  getProviderBookings,
  getProviderListings,
  patchLocalListing,
  removeProviderListing,
  uploadLocalListings,
  type ProviderListingRecord
} from "../../../services/providerWorkflow";

const coverFor = providerCoverFor;
const moneyLabel = formatProviderRate;

const BG = "#121412";
const CARD = "#1B1F1B";
const HAIRLINE = "rgba(255,255,255,0.08)";

type RentalTab = "inventory" | "bookings" | "payments" | "reports";
type BookingStatusCategory = "Pending" | "Confirmed" | "Completed" | "Cancelled";
type BookingStatusFilter = "All" | BookingStatusCategory;

const RENTAL_TABS: Array<{
  id: RentalTab;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}> = [
  { id: "inventory", label: "Inventory", icon: "cube-outline", activeIcon: "cube" },
  { id: "bookings", label: "Bookings", icon: "calendar-outline", activeIcon: "calendar" },
  { id: "payments", label: "Payments", icon: "wallet-outline", activeIcon: "wallet" },
  { id: "reports", label: "Reports", icon: "bar-chart-outline", activeIcon: "bar-chart" }
];

const LISTING_TYPE_OPTIONS = ["All", "Equipment", "Machinery", "Drivers", "Labors", "Land", "Warehouse"] as const;

const BOOKING_TYPE_OPTIONS = ["All", "Equipment", "Machinery", "Drivers", "Labors", "Land", "Warehouse"] as const;
const BOOKING_STATUS_TABS: ReadonlyArray<{
  id: BookingStatusFilter;
  label: string;
  accent: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { id: "All", label: "All", accent: APP_LIME, icon: "layers-outline" },
  { id: "Pending", label: "Pending", accent: "#fde047", icon: "time-outline" },
  { id: "Confirmed", label: "Confirmed", accent: APP_LIME, icon: "checkmark-circle-outline" },
  { id: "Completed", label: "Completed", accent: "#38bdf8", icon: "checkmark-done-circle-outline" },
  { id: "Cancelled", label: "Cancelled", accent: "#fca5a5", icon: "close-circle-outline" }
];

type Listing = {
  id: string;
  title: string;
  category: string;
  location: string;
  status: string;
  listingType: string;
  description: string;
  imageUri?: string;
  expandedIntro: string;
  equipmentDetails: string[];
  conditions: string[];
  pricing: string[];
  dailyRate?: number;
  rateUnit?: string;
  bookingMode?: "instant" | "request";
  proofStatus?: string;
  proofNote?: string;
};

type Booking = {
  id: string;
  bookingCode?: string;
  bookingMode?: "instant" | "request";
  title: string;
  category: string;
  location: string;
  bookingType: string;
  status: BookingStatusCategory;
  statusDetail: string;
  badge: string;
  customerName: string;
  customerPhone: string;
  bookingDate: string;
  startTime: string;
  endTime: string;
  duration: string;
  pickupLocation: string;
  requestedOn: string;
  notes: string;
  imageUri?: string;
  amount?: number;
  rateUnit?: string;
};
function RentalTabBar({
  active,
  pendingCount,
  onChange
}: {
  active: RentalTab;
  pendingCount: number;
  onChange: (tab: RentalTab) => void;
}) {
  return (
    <View style={styles.tabBar}>
      {RENTAL_TABS.map((tab) => {
        const selected = active === tab.id;
        return (
          <Pressable
            key={tab.id}
            style={styles.tabItem}
            onPress={() => onChange(tab.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
          >
            <View style={styles.tabIconWrap}>
              <Ionicons
                name={selected ? tab.activeIcon : tab.icon}
                size={20}
                color={selected ? APP_LIME : "#b9c4bd"}
              />
              {tab.id === "bookings" && pendingCount > 0 ? (
                <View style={styles.tabBadge}>
                  <Text style={styles.tabBadgeText}>{pendingCount}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.tabLabel, selected && styles.tabLabelActive]} numberOfLines={1}>
              {tab.label}
            </Text>
            {selected ? <View style={styles.tabIndicator} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function CustomerDetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function inventoryStatusVisual(status: string): {
  label: string;
  bg: string;
  border: string;
  text: string;
  icon: keyof typeof Ionicons.glyphMap;
} {
  const s = status.toLowerCase();
  if (s === "available") {
    return {
      label: "Live & Available",
      bg: "rgba(18, 43, 26, 0.88)",
      border: "rgba(201, 255, 53, 0.55)",
      text: APP_LIME,
      icon: "checkmark-circle"
    };
  }
  if (s === "rejected") {
    return {
      label: "Needs Attention",
      bg: "rgba(69, 20, 24, 0.88)",
      border: "rgba(248, 113, 113, 0.55)",
      text: "#fca5a5",
      icon: "alert-circle"
    };
  }
  return {
    label: status || "Under Review",
    bg: "rgba(51, 39, 12, 0.88)",
    border: "rgba(250, 204, 21, 0.55)",
    text: "#fde047",
    icon: "time"
  };
}

function inventoryTypeIcon(listingType: string): keyof typeof Ionicons.glyphMap {
  if (listingType === "Drivers") return "person-outline";
  if (listingType === "Labors") return "people-outline";
  if (listingType === "Land") return "map-outline";
  if (listingType === "Warehouse") return "business-outline";
  if (listingType === "Machinery") return "cog-outline";
  return "construct-outline";
}

function InventoryListingCard({
  listing,
  onDelete,
  onSave,
  onManageAvailability,
  onUpdateProofs
}: {
  listing: Listing;
  onDelete: (id: string) => Promise<void>;
  onSave: (id: string, title: string, dailyRate: string) => Promise<void>;
  onManageAvailability?: (listing: Listing) => void;
  onUpdateProofs?: (listing: Listing) => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(listing.title);
  const [rate, setRate] = useState(listing.dailyRate ? String(listing.dailyRate) : "");
  const [busy, setBusy] = useState(false);

  const statusTone = inventoryStatusVisual(listing.status);
  const rateText = moneyLabel(listing.dailyRate, listing.rateUnit);
  const channelLabel = listing.expandedIntro.split("·")[1]?.trim() || "Rentals";

  const save = async () => {
    if (title.trim().length < 2) {
      Alert.alert("Listing name", "Enter a listing name.");
      return;
    }
    setBusy(true);
    try {
      await onSave(listing.id, title.trim(), rate.trim());
      setEditing(false);
    } catch (error) {
      Alert.alert("Could not save listing", error instanceof Error ? error.message : "The listing was not updated.");
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    Alert.alert("Delete listing", `Remove ${listing.title}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void onDelete(listing.id).catch((error) => {
            Alert.alert("Could not delete listing", error instanceof Error ? error.message : "The listing was not removed.");
          });
        }
      }
    ]);
  };

  return (
    <View style={styles.invCard}>
      <View style={styles.invRow}>
        <Image
          source={coverFor(listing.title, listing.category, listing.imageUri)}
          style={styles.invThumb}
          resizeMode="cover"
        />
        <View style={styles.invRowCopy}>
          <View style={styles.invRowTop}>
            <Text style={styles.invCardTitle} numberOfLines={1}>
              {listing.title}
            </Text>
            <View style={[styles.invStatusPill, { backgroundColor: statusTone.bg, borderColor: statusTone.border }]}>
              <View style={[styles.invStatusDot, { backgroundColor: statusTone.text }]} />
              <Text style={[styles.invStatusPillText, { color: statusTone.text }]}>
                {listing.status === "Available" ? "Live" : listing.status === "Rejected" ? "Fix" : "Pending"}
              </Text>
            </View>
          </View>

          <Text style={styles.invCardSub} numberOfLines={1}>
            {listing.category} · {/^\d+$/.test(listing.id) ? (listing.bookingMode === "instant" ? "Instant Booking" : "Approval") : channelLabel}
          </Text>
          {listing.proofStatus === "clearer_photo" ? (
            <Pressable onPress={() => onUpdateProofs?.(listing)}>
              <Text style={styles.invCardSub} numberOfLines={2}>
                {listing.proofNote || "Admin asked for updated proofs. Tap to resubmit."}
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.invRowBottom}>
            <Text style={styles.invPriceText}>{rateText}</Text>
            <View style={styles.invActionIcons}>
              {/^\d+$/.test(listing.id) && onManageAvailability ? (
                <Pressable
                  style={styles.invAvailChip}
                  onPress={() => onManageAvailability(listing)}
                  hitSlop={6}
                  accessibilityLabel={`Manage availability for ${listing.title}`}
                >
                  <Ionicons name="calendar-outline" size={13} color={APP_TEXT} />
                  <Text style={styles.invAvailChipText}>Slots</Text>
                </Pressable>
              ) : null}
              <Pressable
                style={styles.invSmallBtn}
                onPress={() => setDetailsOpen((v) => !v)}
                hitSlop={6}
                accessibilityLabel={`Details for ${listing.title}`}
              >
                <Ionicons name={detailsOpen ? "chevron-up" : "information-circle-outline"} size={15} color={APP_TEXT_MUTED} />
              </Pressable>
              <Pressable
                style={styles.invEditChip}
                onPress={() => setEditing((v) => !v)}
                hitSlop={6}
                accessibilityLabel={`Edit ${listing.title}`}
              >
                <Ionicons name="create-outline" size={14} color={APP_LIME} />
                <Text style={styles.invEditChipText}>Edit</Text>
              </Pressable>
              <Pressable
                style={styles.invDelIconBtn}
                onPress={remove}
                hitSlop={6}
                accessibilityLabel={`Delete ${listing.title}`}
              >
                <Ionicons name="trash-outline" size={15} color="#fca5a5" />
              </Pressable>
            </View>
          </View>
        </View>
      </View>

      {detailsOpen ? (
        <View style={styles.invDetailsBox}>
          <CustomerDetailRow label="Category" value={listing.category} />
          <CustomerDetailRow label="Channel" value={channelLabel} />
          <CustomerDetailRow label="Pricing" value={rateText} />
          <CustomerDetailRow label="Status" value={listing.status} />
        </View>
      ) : null}

      {editing ? (
        <View style={styles.invEditPanel}>
          <Text style={styles.invEditFieldLabel}>Asset Name</Text>
          <TextInput
            style={styles.editInput}
            value={title}
            onChangeText={setTitle}
            placeholder="Listing name"
            placeholderTextColor={APP_TEXT_MUTED}
          />
          <Text style={styles.invEditFieldLabel}>Rate (₹ per {listing.rateUnit || "Day"})</Text>
          <TextInput
            style={styles.editInput}
            value={rate}
            onChangeText={setRate}
            placeholder="Daily rate"
            placeholderTextColor={APP_TEXT_MUTED}
            keyboardType="decimal-pad"
          />
          <View style={styles.cardActions}>
            <Pressable style={styles.invDeleteBtn} onPress={() => setEditing(false)} disabled={busy}>
              <Text style={styles.invCancelBtnText}>Cancel</Text>
            </Pressable>
            <Pressable style={styles.invPrimaryBtn} onPress={() => void save()} disabled={busy}>
              <Ionicons name="checkmark" size={15} color={APP_TEXT_ON_LIME} />
              <Text style={styles.invPrimaryBtnText}>{busy ? "Saving…" : "Save"}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function bookingStatusVisual(status: BookingStatusCategory) {
  if (status === "Confirmed") {
    return {
      bar: APP_LIME,
      pillBg: "rgba(201, 255, 53, 0.14)",
      pillBorder: "rgba(201, 255, 53, 0.42)",
      pillText: APP_LIME,
      icon: "checkmark-circle" as const
    };
  }
  if (status === "Completed") {
    return {
      bar: "#38bdf8",
      pillBg: "rgba(56, 189, 248, 0.14)",
      pillBorder: "rgba(56, 189, 248, 0.42)",
      pillText: "#7dd3fc",
      icon: "checkmark-done-circle" as const
    };
  }
  if (status === "Cancelled") {
    return {
      bar: "#f87171",
      pillBg: "rgba(248, 113, 113, 0.14)",
      pillBorder: "rgba(248, 113, 113, 0.42)",
      pillText: "#fca5a5",
      icon: "close-circle" as const
    };
  }
  return {
    bar: "#fde047",
    pillBg: "rgba(250, 204, 21, 0.14)",
    pillBorder: "rgba(250, 204, 21, 0.42)",
    pillText: "#fde047",
    icon: "time" as const
  };
}

function formatRequestedLabel(value: string) {
  const clean = String(value || "").trim();
  if (!clean) return "Recently";
  const ms = Date.parse(clean);
  if (!Number.isFinite(ms)) return clean;
  try {
    return new Date(ms).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  } catch {
    return clean;
  }
}

function customerInitials(name: string) {
  const parts = String(name || "C").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0]?.slice(0, 2) || "C").toUpperCase();
}

function BookingCard({
  booking,
  highlighted,
  onDecide
}: {
  booking: Booking;
  highlighted?: boolean;
  onDecide: (id: string, status: "approved" | "rejected") => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(Boolean(highlighted));
  const [confirmAction, setConfirmAction] = useState<"approved" | "rejected" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    if (highlighted) setExpanded(true);
  }, [highlighted]);

  const pending = booking.status === "Pending";
  const visual = bookingStatusVisual(booking.status);
  const priceText = moneyLabel(booking.amount, booking.rateUnit);

  const runDecision = async (next: "approved" | "rejected") => {
    setSubmitting(true);
    setActionError("");
    try {
      await onDecide(booking.id, next);
      setConfirmAction(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not update booking.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={[styles.bCard, highlighted ? styles.bCardHighlighted : null]}>
      <View style={[styles.bAccentBar, { backgroundColor: visual.bar }]} />
      <View style={styles.bCardInner}>
        {highlighted ? (
          <View style={styles.bHighlightTag}>
            <Ionicons name="notifications" size={11} color={APP_TEXT_ON_LIME} />
            <Text style={styles.bHighlightTagText}>Matched Notification Booking</Text>
          </View>
        ) : null}

        <View style={styles.bHeaderRow}>
          <Image
            source={coverFor(booking.title, booking.category, booking.imageUri)}
            style={styles.bThumb}
            resizeMode="cover"
          />
          <View style={styles.bHeaderCopy}>
            <View style={styles.bHeaderTop}>
              <Text style={styles.bTitle} numberOfLines={2}>
                {booking.title}
              </Text>
              <View style={[styles.bStatusPill, { backgroundColor: visual.pillBg, borderColor: visual.pillBorder }]}>
                <Ionicons name={visual.icon} size={12} color={visual.pillText} />
                <Text style={[styles.bStatusText, { color: visual.pillText }]}>{booking.badge}</Text>
              </View>
            </View>
            <View style={styles.bSubMetaRow}>
              <Text style={styles.bCategoryText}>{booking.category}</Text>
              {booking.amount ? (
                <>
                  <Text style={styles.bDot}>•</Text>
                  <Text style={styles.bPriceText}>{priceText}</Text>
                </>
              ) : null}
            </View>
            <Text style={styles.bStatusDetail}>{booking.statusDetail}</Text>
          </View>
        </View>

        <View style={styles.bCustomerStrip}>
          <View style={styles.bAvatar}>
            <Text style={styles.bAvatarText}>{customerInitials(booking.customerName)}</Text>
          </View>
          <View style={styles.bCustomerCopy}>
            <Text style={styles.bCustomerName} numberOfLines={1}>
              {booking.customerName || "Farmer"}
            </Text>
            <Text style={styles.bCustomerSub} numberOfLines={1}>
              Verified CropVibe Customer
            </Text>
          </View>
          <View style={styles.bCustomerVerifiedPill}>
            <Ionicons name="shield-checkmark" size={12} color={APP_LIME} />
            <Text style={styles.bCustomerVerifiedText}>Booked</Text>
          </View>
        </View>

        <View style={styles.bInfoBox}>
          <View style={styles.bInfoRow}>
            <Ionicons name="calendar-outline" size={15} color={APP_LIME} />
            <Text style={styles.bInfoLabel}>Schedule</Text>
            <Text style={styles.bInfoVal} numberOfLines={2}>
              {booking.bookingDate || "Date not set"}
              {booking.startTime ? ` · ${booking.startTime}${booking.endTime ? ` – ${booking.endTime}` : ""}` : ""}
            </Text>
          </View>
          <View style={styles.bInfoDivider} />
          <View style={styles.bInfoRow}>
            <Ionicons name="location-outline" size={15} color={APP_LIME} />
            <Text style={styles.bInfoLabel}>Location</Text>
            <Text style={styles.bInfoVal} numberOfLines={2}>
              {booking.pickupLocation || booking.location || "Farm pickup / on-site"}
            </Text>
          </View>
        </View>

        {expanded ? (
          <View style={styles.bExpandedBox}>
            <CustomerDetailRow label="Booking ID" value={booking.bookingCode || `#${booking.id}`} />
            {booking.bookingMode ? (
              <CustomerDetailRow
                label="Flow"
                value={booking.bookingMode === "instant" ? "Instant Booking" : "Provider Approval"}
              />
            ) : null}
            {booking.duration ? <CustomerDetailRow label="Duration" value={booking.duration} /> : null}
            <CustomerDetailRow label="Requested" value={formatRequestedLabel(booking.requestedOn)} />
            <CustomerDetailRow label="Service Type" value={booking.bookingType} />
            {booking.notes ? (
              <View style={styles.notesBox}>
                <Text style={styles.notesLabel}>Customer Note</Text>
                <Text style={styles.notesText}>{booking.notes}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {actionError ? <Text style={styles.bErrorText}>{actionError}</Text> : null}

        {pending && confirmAction ? (
          <View style={styles.bConfirmBox}>
            <Text style={styles.bConfirmText}>
              {confirmAction === "approved"
                ? `Approve "${booking.title}" for ${booking.customerName}?`
                : `Reject "${booking.title}" from ${booking.customerName}?`}
            </Text>
            <View style={styles.bActionRow}>
              <Pressable
                style={styles.bOutlineBtn}
                onPress={() => setConfirmAction(null)}
                disabled={submitting}
              >
                <Text style={styles.bOutlineBtnText}>Back</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.bPrimaryBtn,
                  confirmAction === "rejected" ? styles.bDangerFillBtn : null
                ]}
                onPress={() => void runDecision(confirmAction)}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color={confirmAction === "rejected" ? "#ffffff" : APP_TEXT_ON_LIME} />
                ) : (
                  <Text
                    style={[
                      styles.bPrimaryBtnText,
                      confirmAction === "rejected" ? { color: "#ffffff" } : null
                    ]}
                  >
                    {confirmAction === "approved" ? "Confirm Approve" : "Confirm Reject"}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.bFooterRow}>
            <Pressable
              style={styles.bDetailsToggleBtn}
              onPress={() => setExpanded((v) => !v)}
              accessibilityRole="button"
            >
              <Text style={styles.bDetailsToggleText}>{expanded ? "Hide Details" : "Booking Details"}</Text>
              <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={APP_LIME} />
            </Pressable>

            {pending ? (
              <View style={styles.bPendingActions}>
                <Pressable
                  style={styles.bRejectPill}
                  onPress={() => setConfirmAction("rejected")}
                  accessibilityRole="button"
                >
                  <Ionicons name="close" size={14} color="#fca5a5" />
                  <Text style={styles.bRejectPillText}>Reject</Text>
                </Pressable>
                <Pressable
                  style={styles.bApprovePill}
                  onPress={() => setConfirmAction("approved")}
                  accessibilityRole="button"
                >
                  <Ionicons name="checkmark" size={14} color={APP_TEXT_ON_LIME} />
                  <Text style={styles.bApprovePillText}>Approve</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

function listingTypeFor(category: string, title = "") {
  const text = `${category} ${title}`.toLowerCase();
  if (text.includes("driver")) return "Drivers";
  if (text.includes("labo")) return "Labors";
  if (text.includes("land") || text.includes("farmland") || text.includes("acre")) return "Land";
  if (text.includes("warehouse")) return "Warehouse";
  if (text.includes("machin") || text.includes("tractor") || text.includes("pump")) return "Machinery";
  return "Equipment";
}

function normalizeBookingStatus(status?: string): { status: BookingStatusCategory; detail: string } {
  const value = String(status || "pending").trim().toLowerCase();
  if (value === "reserved") {
    return { status: "Confirmed", detail: "Slot reserved · Awaiting instant payment" };
  }
  if (value === "payment_pending" || value === "payment pending") {
    return { status: "Confirmed", detail: "Approved · Awaiting payment (30 min)" };
  }
  if (value === "approved" || value === "confirmed") {
    return { status: "Confirmed", detail: "Confirmed & scheduled" };
  }
  if (value === "completed") {
    return { status: "Completed", detail: "Rental completed" };
  }
  if (value === "expired") {
    return { status: "Cancelled", detail: "Hold / payment window expired" };
  }
  if (value === "payment_failed") {
    return { status: "Cancelled", detail: "Payment failed · Slot released" };
  }
  if (value === "refund_required") {
    return { status: "Cancelled", detail: "Refund initiated · Hold expired" };
  }
  if (value === "rejected" || value === "declined" || value === "cancelled") {
    return { status: "Cancelled", detail: "Declined / cancelled" };
  }
  return { status: "Pending", detail: "Awaiting your approval" };
}

function toInventoryListing(row: ProviderListingRecord): Listing {
  const onServer = /^\d+$/.test(String(row.id));
  const status = !onServer
    ? "Not sent to admin"
    : row.status === "approved"
      ? "Available"
      : row.status === "rejected"
        ? "Rejected"
        : "Waiting for approval";
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    location: "Your listing",
    status,
    listingType: listingTypeFor(row.category, row.title),
    description: `${row.title} is ${status.toLowerCase()}.`,
    imageUri: row.imageUri,
    expandedIntro: `${row.title} · ${row.channel}`,
    equipmentDetails: [`Category: ${row.category}`, `Channel: ${row.channel}`],
    conditions: [],
    pricing: [moneyLabel(row.dailyRate, row.rateUnit), `Status: ${status}`],
    dailyRate: row.dailyRate,
    rateUnit: row.rateUnit,
    bookingMode: row.bookingMode === "instant" ? "instant" : "request",
    proofStatus: row.proofStatus,
    proofNote: row.proofNote
  };
}

function InventoryTab({
  listings,
  onDelete,
  onSave,
  onAddAsset,
  onManageAvailability,
  onUpdateProofs
}: {
  listings: Listing[];
  onDelete: (id: string) => Promise<void>;
  onSave: (id: string, title: string, dailyRate: string) => Promise<void>;
  onAddAsset: () => void;
  onManageAvailability: (listing: Listing) => void;
  onUpdateProofs: (listing: Listing) => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | "Available" | "Pending">("All");
  const [typeFilter, setTypeFilter] = useState<string>("All");

  const stats = useMemo(() => {
    let available = 0;
    let pending = 0;
    for (const item of listings) {
      if (item.status === "Available") available += 1;
      else if (item.status !== "Rejected") pending += 1;
    }
    return { total: listings.length, available, pending };
  }, [listings]);

  const visibleListings = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return listings.filter((listing) => {
      if (statusFilter === "Available" && listing.status !== "Available") return false;
      if (statusFilter === "Pending" && (listing.status === "Available" || listing.status === "Rejected")) return false;
      if (typeFilter !== "All" && listing.listingType !== typeFilter) return false;
      if (needle) {
        const hay = `${listing.title} ${listing.category} ${listing.listingType} ${listing.status}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [listings, search, statusFilter, typeFilter]);

  const statusChips: Array<{ id: "All" | "Available" | "Pending"; label: string; count: number; icon: keyof typeof Ionicons.glyphMap }> = [
    { id: "All", label: "All Assets", count: stats.total, icon: "grid-outline" },
    { id: "Available", label: "Live", count: stats.available, icon: "checkmark-circle-outline" },
    { id: "Pending", label: "Pending", count: stats.pending, icon: "time-outline" }
  ];

  const usedTypeOptions = useMemo(() => {
    const present = new Set(listings.map((item) => item.listingType));
    const list = LISTING_TYPE_OPTIONS.filter((opt) => opt === "All" || present.has(opt));
    return list.length > 2 ? list : [];
  }, [listings]);

  const hasActiveFilter = statusFilter !== "All" || typeFilter !== "All" || search.trim().length > 0;

  return (
    <ScrollView
      style={styles.tabScroll}
      contentContainerStyle={styles.tabContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.bSearchRow}>
        <Ionicons name="search" size={16} color={APP_LIME} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search tractor, pump, land..."
          placeholderTextColor={APP_TEXT_MUTED}
          style={styles.bSearchInput}
          returnKeyType="search"
        />
        {search.length > 0 ? (
          <Pressable onPress={() => setSearch("")} hitSlop={8}>
            <Ionicons name="close-circle" size={16} color={APP_TEXT_MUTED} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bChipsScroll} contentContainerStyle={styles.bChipsRow}>
        {statusChips.map((chip) => {
          const active = statusFilter === chip.id;
          return (
            <Pressable
              key={chip.id}
              style={[styles.invFilterChip, active ? styles.invFilterChipActive : null]}
              onPress={() => setStatusFilter(chip.id)}
            >
              <Ionicons name={chip.icon} size={14} color={active ? APP_TEXT_ON_LIME : APP_LIME} />
              <Text style={[styles.invFilterChipText, active ? styles.invFilterChipTextActive : null]}>
                {`${chip.label} (${chip.count})`}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {usedTypeOptions.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bChipsScroll} contentContainerStyle={styles.bChipsRow}>
          {usedTypeOptions.map((opt) => {
            const active = typeFilter === opt;
            return (
              <Pressable
                key={opt}
                style={[styles.bTypeChip, active ? styles.bTypeChipActive : null]}
                onPress={() => setTypeFilter(opt)}
              >
                <Text style={[styles.bTypeChipText, active ? styles.bTypeChipTextActive : null]}>{opt}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {visibleListings.length === 0 ? (
        <View style={styles.invEmptyCard}>
          <View style={styles.invEmptyIconCircle}>
            <Ionicons name="cube-outline" size={30} color={APP_LIME} />
          </View>
          <Text style={styles.bEmptyTitle}>
            {hasActiveFilter ? "No matching assets" : "No rental listings yet"}
          </Text>
          <Text style={styles.bEmptySub}>
            {hasActiveFilter
              ? "Try clearing your search or category filter."
              : "Publish tractors, machinery, drivers, or farmland to start receiving bookings."}
          </Text>
          {hasActiveFilter ? (
            <Pressable
              style={styles.invEmptyBtn}
              onPress={() => {
                setSearch("");
                setStatusFilter("All");
                setTypeFilter("All");
              }}
            >
              <Text style={styles.invEmptyBtnText}>Reset Filters</Text>
            </Pressable>
          ) : (
            <Pressable style={styles.invEmptyBtn} onPress={onAddAsset}>
              <Ionicons name="add" size={16} color={APP_TEXT_ON_LIME} />
              <Text style={styles.invEmptyBtnText}>Add New Asset</Text>
            </Pressable>
          )}
        </View>
      ) : (
        visibleListings.map((listing) => (
          <InventoryListingCard
            key={listing.id}
            listing={listing}
            onDelete={onDelete}
            onSave={onSave}
            onManageAvailability={onManageAvailability}
            onUpdateProofs={onUpdateProofs}
          />
        ))
      )}
    </ScrollView>
  );
}

function BookingsTab({
  bookings,
  statusFilter,
  onChangeStatusFilter,
  focusTitle,
  onClearFocus,
  onDecide
}: {
  bookings: Booking[];
  statusFilter: BookingStatusFilter;
  onChangeStatusFilter: (next: BookingStatusFilter) => void;
  focusTitle: string | null;
  onClearFocus: () => void;
  onDecide: (id: string, status: "approved" | "rejected") => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("All");

  const counts = useMemo(() => {
    const map: Record<BookingStatusFilter, number> = {
      All: bookings.length,
      Pending: 0,
      Confirmed: 0,
      Completed: 0,
      Cancelled: 0
    };
    for (const b of bookings) {
      map[b.status] += 1;
    }
    return map;
  }, [bookings]);

  const matchesFocus = useCallback(
    (b: Booking) => {
      if (!focusTitle) return false;
      const needle = focusTitle.trim().toLowerCase();
      if (!needle) return false;
      return b.title.trim().toLowerCase().includes(needle) || needle.includes(b.title.trim().toLowerCase());
    },
    [focusTitle]
  );

  const visibleBookings = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = bookings.filter((b) => {
      if (statusFilter !== "All" && b.status !== statusFilter) return false;
      if (typeFilter !== "All" && b.bookingType !== typeFilter) return false;
      if (needle) {
        const hay = `${b.title} ${b.customerName} ${b.pickupLocation} ${b.location} ${b.category}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    if (!focusTitle) return filtered;
    return [...filtered].sort((a, b) => Number(matchesFocus(b)) - Number(matchesFocus(a)));
  }, [bookings, focusTitle, matchesFocus, search, statusFilter, typeFilter]);

  return (
    <ScrollView
      style={styles.tabScroll}
      contentContainerStyle={styles.tabContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bChipsScroll} contentContainerStyle={styles.bChipsRow}>
        {BOOKING_STATUS_TABS.map((tab) => {
          const active = statusFilter === tab.id;
          return (
            <Pressable
              key={tab.id}
              style={[
                styles.bStatusFilterChip,
                active ? { backgroundColor: tab.accent, borderColor: tab.accent } : null
              ]}
              onPress={() => onChangeStatusFilter(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <Ionicons name={tab.icon} size={14} color={active ? "#121412" : tab.accent} />
              <Text style={[styles.bStatusFilterText, active ? styles.bStatusFilterTextActive : null]}>
                {`${tab.label} (${counts[tab.id]})`}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.bSearchRow}>
        <Ionicons name="search" size={16} color={APP_LIME} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search booking, customer, or place..."
          placeholderTextColor={APP_TEXT_MUTED}
          style={styles.bSearchInput}
          returnKeyType="search"
        />
        {search.length > 0 ? (
          <Pressable onPress={() => setSearch("")} hitSlop={8}>
            <Ionicons name="close-circle" size={16} color={APP_TEXT_MUTED} />
          </Pressable>
        ) : null}
      </View>

      {BOOKING_TYPE_OPTIONS.filter((opt) => opt === "All" || bookings.some((b) => b.bookingType === opt)).length > 2 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bChipsScroll} contentContainerStyle={styles.bChipsRow}>
          {BOOKING_TYPE_OPTIONS.filter((opt) => opt === "All" || bookings.some((b) => b.bookingType === opt)).map((opt) => {
            const active = typeFilter === opt;
            return (
              <Pressable
                key={opt}
                style={[styles.bTypeChip, active ? styles.bTypeChipActive : null]}
                onPress={() => setTypeFilter(opt)}
              >
                <Text style={[styles.bTypeChipText, active ? styles.bTypeChipTextActive : null]}>{opt}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {focusTitle ? (
        <View style={styles.bFocusBanner}>
          <Ionicons name="notifications-outline" size={15} color={APP_LIME} />
          <Text style={styles.bFocusBannerText} numberOfLines={1}>
            Highlighting booking: {focusTitle}
          </Text>
          <Pressable onPress={onClearFocus} hitSlop={8}>
            <Text style={styles.bFocusClearText}>Clear</Text>
          </Pressable>
        </View>
      ) : null}

      {visibleBookings.length === 0 ? (
        <View style={styles.bEmptyCard}>
          <View style={styles.bEmptyIconWell}>
            <Ionicons name="calendar-clear-outline" size={26} color={APP_LIME} />
          </View>
          <Text style={styles.bEmptyTitle}>
            {statusFilter === "All" ? "No bookings yet" : `No ${statusFilter.toLowerCase()} bookings`}
          </Text>
          <Text style={styles.bEmptySub}>
            {statusFilter === "All"
              ? "Customer booking requests for your tractors, equipment, and services will appear here."
              : "Try switching to All or another status tab to view all bookings."}
          </Text>
          {statusFilter !== "All" || typeFilter !== "All" || search.trim() ? (
            <Pressable
              style={styles.bEmptyResetBtn}
              onPress={() => {
                onChangeStatusFilter("All");
                setTypeFilter("All");
                setSearch("");
                onClearFocus();
              }}
            >
              <Text style={styles.bEmptyResetText}>Show All Bookings</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        visibleBookings.map((booking) => (
          <BookingCard
            key={booking.id}
            booking={booking}
            highlighted={matchesFocus(booking)}
            onDecide={onDecide}
          />
        ))
      )}
    </ScrollView>
  );
}

function PaymentsTab({
  bookings,
  onOpenPayouts
}: {
  bookings: Booking[];
  onOpenPayouts: () => void;
}) {
  const confirmed = bookings.filter((b) => b.status === "Confirmed" || b.status === "Completed");
  const totalConfirmed = confirmed.reduce((sum, b) => sum + (b.amount || 0), 0);
  const pendingAmt = bookings
    .filter((b) => b.status === "Pending")
    .reduce((sum, b) => sum + (b.amount || 0), 0);

  return (
    <ScrollView style={styles.tabScroll} contentContainerStyle={styles.tabContent} showsVerticalScrollIndicator={false}>
      <LinearGradient
        colors={["#122B1A", "#183C24", "#111A14"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.summaryHero}
      >
        <Text style={styles.summaryKicker}>Confirmed Earnings</Text>
        <Text style={styles.summaryAmount}>{`₹${Math.round(totalConfirmed).toLocaleString("en-IN")}`}</Text>
        <View style={styles.summaryStatsRow}>
          <Text style={styles.summaryMeta}>{`${confirmed.length} Confirmed`}</Text>
          <Text style={styles.summaryMeta}>•</Text>
          <Text style={styles.summaryMeta}>{`₹${Math.round(pendingAmt).toLocaleString("en-IN")} Pending`}</Text>
        </View>
        <Pressable style={styles.payoutBtn} onPress={onOpenPayouts}>
          <Ionicons name="wallet-outline" size={16} color={APP_TEXT_ON_LIME} />
          <Text style={styles.payoutBtnText}>Payout Settings</Text>
        </Pressable>
      </LinearGradient>

      {!bookings.length ? (
        <View style={styles.emptyReportCard}>
          <Text style={styles.placeholderTitle}>No payments yet</Text>
          <Text style={styles.placeholderSub}>Payments for customer bookings will appear here automatically.</Text>
        </View>
      ) : (
        bookings.map((row) => (
          <View key={row.id} style={styles.card}>
            <View style={styles.paymentRow}>
              <View style={styles.paymentCopy}>
                <Text style={styles.cardTitle}>{row.title}</Text>
                <Text style={styles.cardDesc}>
                  {row.customerName || "Customer"} · {row.bookingDate || "Date not set"}
                </Text>
              </View>
              <View style={styles.paymentRight}>
                <Text style={styles.cardMetaAccent}>{moneyLabel(row.amount, row.rateUnit)}</Text>
                <Text style={styles.paymentStatus}>{row.status}</Text>
              </View>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

function ReportsTab({ listings, bookings }: { listings: Listing[]; bookings: Booking[] }) {
  const availableCount = listings.filter((l) => l.status === "Available").length;
  const pendingApprovalCount = listings.filter((l) => l.status === "Waiting for approval").length;
  const approvedBookings = bookings.filter((b) => b.status === "Confirmed" || b.status === "Completed").length;
  const pendingBookings = bookings.filter((b) => b.status === "Pending").length;
  const rejectedBookings = bookings.filter((b) => b.status === "Cancelled").length;
  const totalBookings = Math.max(1, bookings.length);
  const approvalRate = bookings.length > 0 ? Math.round((approvedBookings / bookings.length) * 100) : 0;

  const assetCounts = new Map<string, number>();
  for (const b of bookings) {
    const key = b.title || "Equipment";
    assetCounts.set(key, (assetCounts.get(key) || 0) + 1);
  }
  const topAssets = Array.from(assetCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  return (
    <ScrollView style={styles.tabScroll} contentContainerStyle={styles.tabContent} showsVerticalScrollIndicator={false}>
      <View style={styles.reportGrid}>
        <View style={styles.reportStatCard}>
          <Text style={styles.reportStatValue}>{listings.length}</Text>
          <Text style={styles.reportStatLabel}>Total Fleet</Text>
        </View>
        <View style={styles.reportStatCard}>
          <Text style={[styles.reportStatValue, { color: APP_LIME }]}>{availableCount}</Text>
          <Text style={styles.reportStatLabel}>Live Assets</Text>
        </View>
        <View style={styles.reportStatCard}>
          <Text style={styles.reportStatValue}>{`${approvalRate}%`}</Text>
          <Text style={styles.reportStatLabel}>Approval Rate</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.detailSectionTitle}>Booking Funnel</Text>
        {[
          { label: "Approved / Completed", count: approvedBookings, color: APP_LIME },
          { label: "Pending Review", count: pendingBookings, color: "#fde047" },
          { label: "Rejected", count: rejectedBookings, color: "#fca5a5" }
        ].map((item) => (
          <View key={item.label} style={styles.barRow}>
            <View style={styles.barLabelRow}>
              <Text style={styles.barLabel}>{item.label}</Text>
              <Text style={[styles.barCount, { color: item.color }]}>{item.count}</Text>
            </View>
            <View style={styles.barTrack}>
              <View
                style={[
                  styles.barFill,
                  {
                    width: `${Math.min(100, Math.round((item.count / totalBookings) * 100))}%`,
                    backgroundColor: item.color
                  }
                ]}
              />
            </View>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.detailSectionTitle}>Fleet Status</Text>
        <Text style={styles.cardDesc}>
          {`${availableCount} active · ${pendingApprovalCount} awaiting admin approval · ${listings.length - availableCount - pendingApprovalCount} other`}
        </Text>
      </View>

      {topAssets.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.detailSectionTitle}>Most Booked Assets</Text>
          {topAssets.map(([title, count]) => (
            <View key={title} style={styles.topAssetRow}>
              <Text style={styles.detailValue} numberOfLines={1}>
                {title}
              </Text>
              <Text style={styles.cardMetaAccent}>{`${count} booking${count === 1 ? "" : "s"}`}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

export function ProviderRentalScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<any>>();
  const route = useRoute<RouteProp<ProviderTabParamList, "Rental">>();
  const { token } = useAuth();
  const [activeTab, setActiveTab] = useState<RentalTab>(route.params?.initialTab || "inventory");
  const [bookingStatusFilter, setBookingStatusFilter] = useState<BookingStatusFilter>(
    route.params?.bookingStatus || "All"
  );
  const [focusBookingTitle, setFocusBookingTitle] = useState<string | null>(
    route.params?.focusBookingTitle || null
  );
  const [inventory, setInventory] = useState<Listing[]>([]);
  const [liveBookings, setLiveBookings] = useState<Booking[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [availabilityListing, setAvailabilityListing] = useState<Listing | null>(null);
  const [proofListing, setProofListing] = useState<Listing | null>(null);
  const [proofDraft, setProofDraft] = useState<ListingProofDraft>(emptyProofDraft());
  const [proofRequirements, setProofRequirements] = useState<ListingProofRequirements | null>(null);

  useEffect(() => {
    const params = route.params;
    if (!params) return;
    if (params.initialTab) {
      setActiveTab(params.initialTab);
    }
    if (params.bookingStatus) {
      setBookingStatusFilter(params.bookingStatus);
    }
    setFocusBookingTitle(params.focusBookingTitle || null);
  }, [
    route.params,
    route.params?.navNonce,
    route.params?.initialTab,
    route.params?.bookingStatus,
    route.params?.focusBookingTitle
  ]);

  useEffect(() => {
    if (!focusBookingTitle || !liveBookings.length || bookingStatusFilter === "All") return;
    const needle = focusBookingTitle.trim().toLowerCase();
    if (!needle) return;
    const matchesInCurrentStatus = liveBookings.some(
      (b) =>
        b.status === bookingStatusFilter &&
        (b.title.trim().toLowerCase().includes(needle) || needle.includes(b.title.trim().toLowerCase()))
    );
    if (matchesInCurrentStatus) return;
    const fallbackMatch = liveBookings.find(
      (b) => b.title.trim().toLowerCase().includes(needle) || needle.includes(b.title.trim().toLowerCase())
    );
    if (fallbackMatch) {
      setBookingStatusFilter(fallbackMatch.status);
    }
  }, [bookingStatusFilter, focusBookingTitle, liveBookings]);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const storedListings = await uploadLocalListings(token).catch(() => getProviderListings());
      const rentalListings = storedListings.filter((row) => String(row.channel || "Rental").toLowerCase() === "rental");
      const ownIds = new Set(rentalListings.map((row) => String(row.id)));
      const ownTitles = new Set(rentalListings.map((row) => row.title.trim().toLowerCase()).filter(Boolean));
      const rateById = new Map(rentalListings.map((row) => [String(row.id), row]));
      const rateByTitle = new Map(rentalListings.map((row) => [row.title.trim().toLowerCase(), row]));
      const remote = token ? await fetchProviderBookings(token).catch(() => ({ bookings: [] })) : { bookings: [] };
      const localBookings = (await getProviderBookings()).filter(
        (booking) => ownIds.has(String(booking.listingId)) || ownTitles.has(booking.listingTitle.trim().toLowerCase())
      );
      const seen = new Set<string>();
      const merged: Booking[] = [];
      for (const booking of remote.bookings || []) {
        const key = String(booking.id);
        if (seen.has(key)) continue;
        seen.add(`title:${booking.title}|${booking.date}`);
        seen.add(key);
        const amount = Number(String(booking.amount ?? "").replace(/[^0-9.]/g, ""));
        const normalized = normalizeBookingStatus(booking.status);
        const [slotStart = "", slotEnd = ""] = String(booking.time || "").split(/\s*[-–]\s*/);
        const durationHrs = Number(booking.durationHours);
        merged.push({
          id: key,
          bookingCode: booking.bookingCode || "",
          bookingMode: booking.bookingMode === "instant" ? "instant" : booking.bookingMode === "request" ? "request" : undefined,
          title: booking.title,
          category: booking.category || "Booking",
          location: booking.location,
          bookingType: listingTypeFor(booking.category || "", booking.title),
          status: normalized.status,
          statusDetail: normalized.detail,
          badge: normalized.status,
          customerName: booking.customerName || "Customer",
          customerPhone: booking.customerPhone || "",
          bookingDate: booking.date || "",
          startTime: slotStart.trim(),
          endTime: slotEnd.trim(),
          duration: Number.isFinite(durationHrs) && durationHrs > 0 ? `${durationHrs} hr${durationHrs === 1 ? "" : "s"}` : "",
          pickupLocation: booking.location || "",
          requestedOn: booking.createdAt || "",
          notes: booking.note || "",
          amount: Number.isFinite(amount) && amount > 0 ? amount : undefined,
          rateUnit: booking.rateUnit || undefined
        });
      }
      for (const booking of localBookings) {
        const key = `${booking.listingTitle}|${booking.bookingDate}`;
        if (seen.has(key) || seen.has(booking.id)) continue;
        seen.add(key);
        const match = rateById.get(String(booking.listingId)) || rateByTitle.get(booking.listingTitle.trim().toLowerCase());
        merged.push({
          id: booking.id,
          title: booking.listingTitle,
          category: match?.category || "Booking",
          location: booking.pickupLocation,
          bookingType: listingTypeFor(match?.category || "", booking.listingTitle),
          status: "Pending",
          statusDetail: "Awaiting your approval",
          badge: "Pending",
          customerName: booking.customerName,
          customerPhone: booking.customerPhone,
          bookingDate: booking.bookingDate,
          startTime: booking.startTime,
          endTime: booking.endTime,
          duration: booking.duration,
          pickupLocation: booking.pickupLocation,
          requestedOn: booking.createdAt,
          notes: booking.notes || "",
          imageUri: match?.imageUri,
          amount: match?.dailyRate,
          rateUnit: match?.rateUnit
        });
      }
      setInventory(rentalListings.map(toInventoryListing));
      setLiveBookings(merged);
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  const deleteListing = async (id: string) => {
    if (/^\d+$/.test(id)) {
      if (!token) throw new Error("Sign in again, then delete the listing.");
      await deleteProviderListing(token, id);
    }
    await removeProviderListing(id);
    await load();
  };

  const saveListing = async (id: string, title: string, dailyRate: string) => {
    const amount = Number(dailyRate.replace(/[^0-9.]/g, ""));
    if (/^\d+$/.test(id)) {
      if (!token) throw new Error("Sign in again, then save the listing.");
      await updateProviderListing(token, id, {
        title,
        dailyRate: Number.isFinite(amount) && amount > 0 ? amount : undefined
      });
    }
    await patchLocalListing(id, { title, dailyRate: Number.isFinite(amount) ? amount : undefined });
    await load();
  };

  const decideBooking = async (id: string, status: "approved" | "rejected") => {
    if (!/^\d+$/.test(id)) throw new Error("This booking is only saved on the phone.");
    if (!token) throw new Error("Sign in again, then update the booking.");
    await decideProviderBooking(token, id, status);
    const normalized = normalizeBookingStatus(status === "approved" ? "payment_pending" : "rejected");
    setLiveBookings((rows) =>
      rows.map((row) =>
        row.id === id
          ? { ...row, status: normalized.status, statusDetail: normalized.detail, badge: normalized.status }
          : row
      )
    );
  };

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const pendingCount = liveBookings.filter((b) => b.status === "Pending").length;

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      <View style={styles.fleetHeader}>
        <View style={styles.fleetHeaderCopy}>
          <Text style={styles.fleetTitle}>Fleet &amp; Orders</Text>
          <Text style={styles.fleetSub}>
            {`${inventory.length} asset${inventory.length === 1 ? "" : "s"} · ${liveBookings.length} booking${liveBookings.length === 1 ? "" : "s"}`}
          </Text>
        </View>
        <View style={styles.fleetHeaderActions}>
          <Pressable
            style={styles.addAssetBtn}
            onPress={() => navigation.navigate("ProviderNewListing")}
            accessibilityRole="button"
          >
            <Ionicons name="add" size={16} color={APP_TEXT_ON_LIME} />
            <Text style={styles.addAssetText}>Add</Text>
          </Pressable>
          <Pressable style={styles.refreshBtn} onPress={() => void load()} disabled={refreshing} accessibilityLabel="Refresh fleet">
            <Ionicons name="refresh" size={17} color={APP_LIME} />
          </Pressable>
        </View>
      </View>
      <RentalTabBar active={activeTab} pendingCount={pendingCount} onChange={setActiveTab} />

      {activeTab === "inventory" ? (
        <InventoryTab
          listings={inventory}
          onDelete={deleteListing}
          onSave={saveListing}
          onAddAsset={() => navigation.navigate("ProviderNewListing")}
          onManageAvailability={(listing) => setAvailabilityListing(listing)}
          onUpdateProofs={(listing) => {
            setProofListing(listing);
            setProofDraft(emptyProofDraft());
            setProofRequirements(null);
          }}
        />
      ) : null}
      {activeTab === "bookings" ? (
        <BookingsTab
          bookings={liveBookings}
          statusFilter={bookingStatusFilter}
          onChangeStatusFilter={setBookingStatusFilter}
          focusTitle={focusBookingTitle}
          onClearFocus={() => setFocusBookingTitle(null)}
          onDecide={decideBooking}
        />
      ) : null}
      {activeTab === "payments" ? (
        <PaymentsTab bookings={liveBookings} onOpenPayouts={() => navigation.navigate("ProviderPayouts")} />
      ) : null}
      {activeTab === "reports" ? <ReportsTab listings={inventory} bookings={liveBookings} /> : null}
      <Modal visible={Boolean(proofListing)} animationType="slide" onRequestClose={() => setProofListing(null)}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, backgroundColor: BG }}>
          {proofListing && token ? (
            <>
              <Text style={{ color: APP_TEXT, fontSize: 20, fontWeight: "800" }}>Update proofs</Text>
              <ListingProofFields
                token={token}
                category={proofListing.category}
                channel="Rental"
                title={proofListing.title}
                draft={proofDraft}
                onChange={setProofDraft}
                onRequirements={setProofRequirements}
              />
              <Pressable
                style={styles.addAssetBtn}
                onPress={() => {
                  const gap = proofGap(proofRequirements, proofDraft);
                  if (gap) {
                    Alert.alert("Listing proofs", gap);
                    return;
                  }
                  void resubmitListingProofs(token, proofListing.id, { fields: proofDraft.fields, files: proofDraft.files })
                    .then(() => {
                      setProofListing(null);
                      return load();
                    })
                    .catch((error) => {
                      Alert.alert("Could not resubmit proofs", error instanceof Error ? error.message : "Try again.");
                    });
                }}
              >
                <Text style={styles.addAssetText}>Resubmit proofs</Text>
              </Pressable>
              <Pressable onPress={() => setProofListing(null)}>
                <Text style={{ color: APP_LIME, marginTop: 12 }}>Close</Text>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </Modal>
      <ProviderAvailabilityModal
        listing={availabilityListing}
        token={token}
        onClose={() => setAvailabilityListing(null)}
        onSaved={(listingId, mode) =>
          setInventory((prev) =>
            prev.map((item) => (item.id === listingId ? { ...item, bookingMode: mode } : item))
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BG },
  fleetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
    gap: 10
  },
  fleetHeaderCopy: { flex: 1 },
  fleetTitle: { color: "#ffffff", fontSize: 22, fontWeight: "800" },
  fleetSub: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2 },
  fleetHeaderActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  addAssetBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7
  },
  addAssetText: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "800" },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: HAIRLINE,
    alignItems: "center",
    justifyContent: "center"
  },
  refreshText: {
    color: APP_LIME,
    fontSize: 13,
    fontWeight: "700"
  },
  tabIconWrap: { position: "relative" },
  tabBadge: {
    position: "absolute",
    top: -5,
    right: -9,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#fde047",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3
  },
  tabBadgeText: { color: "#121412", fontSize: 9, fontWeight: "900" },
  summaryHero: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 18
  },
  summaryKicker: { color: "#b7d4c0", fontSize: 12, fontWeight: "700" },
  summaryAmount: { color: APP_LIME, fontSize: 30, fontWeight: "900", marginTop: 4 },
  summaryStatsRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 },
  summaryMeta: { color: "#dbe8df", fontSize: 12, fontWeight: "600" },
  payoutBtn: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 14,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8
  },
  payoutBtnText: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "800" },
  emptyReportCard: {
    backgroundColor: CARD,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: HAIRLINE,
    padding: 22,
    alignItems: "center"
  },
  paymentRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  paymentCopy: { flex: 1, minWidth: 0 },
  paymentRight: { alignItems: "flex-end" },
  paymentStatus: { color: APP_TEXT_MUTED, fontSize: 11, fontWeight: "700", marginTop: 4 },
  reportGrid: { flexDirection: "row", gap: 10 },
  reportStatCard: {
    flex: 1,
    backgroundColor: CARD,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: HAIRLINE,
    padding: 12,
    alignItems: "center"
  },
  reportStatValue: { color: "#ffffff", fontSize: 20, fontWeight: "800" },
  reportStatLabel: { color: APP_TEXT_MUTED, fontSize: 11, fontWeight: "600", marginTop: 3 },
  barRow: { marginTop: 10 },
  barLabelRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 5 },
  barLabel: { color: APP_TEXT, fontSize: 12, fontWeight: "600" },
  barCount: { fontSize: 12, fontWeight: "800" },
  barTrack: { height: 7, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.08)", overflow: "hidden" },
  barFill: { height: "100%", borderRadius: 4 },
  topAssetRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: HAIRLINE
  },
  tabBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 0,
    borderBottomWidth: 0.86,
    borderBottomColor: HAIRLINE,
    backgroundColor: BG
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    paddingBottom: 10,
    gap: 4,
    minWidth: 0
  },
  tabIcon: {
    width: 20,
    height: 20
  },
  tabLabel: {
    color: APP_TEXT,
    fontSize: 10,
    fontWeight: "600",
    textAlign: "center",
    includeFontPadding: false
  },
  tabLabelActive: {
    color: APP_LIME
  },
  tabIndicator: {
    position: "absolute",
    bottom: 0,
    left: "12%",
    right: "12%",
    height: 2,
    borderRadius: 1,
    backgroundColor: APP_LIME
  },
  tabScroll: { flex: 1 },
  tabContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 32,
    gap: 14
  },
  filterRow: {
    flexDirection: "row",
    gap: 8,
    zIndex: 10
  },
  filterWrap: {
    flex: 1,
    position: "relative"
  },
  filterChip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: CARD,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: HAIRLINE,
    gap: 4
  },
  filterChipOpen: {
    borderColor: "rgba(201,255,53,0.45)"
  },
  filterText: {
    color: APP_TEXT_MUTED,
    fontSize: 11,
    fontWeight: "600",
    flex: 1,
    includeFontPadding: false
  },
  filterTextOpen: {
    color: APP_LIME
  },
  filterMenu: {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    marginTop: 4,
    backgroundColor: "#333435",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: HAIRLINE,
    overflow: "hidden",
    zIndex: 20,
    elevation: 8
  },
  filterOption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: HAIRLINE
  },
  filterOptionLast: {
    borderBottomWidth: 0
  },
  filterOptionText: {
    color: APP_TEXT,
    fontSize: 13,
    flex: 1,
    paddingRight: 8
  },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.35)",
    alignItems: "center",
    justifyContent: "center"
  },
  radioOn: {
    borderColor: APP_LIME
  },
  radioDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: APP_LIME
  },
  card: {
    backgroundColor: CARD,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: HAIRLINE
  },
  cardHero: {
    position: "relative",
    marginBottom: 12
  },
  cardHeroImage: {
    width: "100%",
    height: 160,
    borderRadius: 10,
    backgroundColor: "#2a2a2a"
  },
  statusBadge: {
    position: "absolute",
    top: 10,
    right: 10,
    backgroundColor: "rgba(0,0,0,0.55)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.35)"
  },
  statusText: {
    color: APP_LIME,
    fontSize: 11,
    fontWeight: "700"
  },
  cardTitle: {
    color: APP_TEXT,
    fontSize: 16,
    fontWeight: "800",
    marginBottom: 4,
    includeFontPadding: false
  },
  cardMeta: {
    fontSize: 12,
    marginBottom: 8
  },
  cardMetaAccent: {
    color: APP_LIME,
    fontWeight: "700"
  },
  cardMetaMuted: {
    color: APP_TEXT_MUTED
  },
  cardDesc: {
    color: APP_TEXT_MUTED,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4
  },
  detailSection: {
    marginTop: 10
  },
  detailSectionTitle: {
    color: APP_TEXT,
    fontSize: 14,
    fontWeight: "800",
    marginBottom: 6
  },
  detailBullet: {
    color: APP_TEXT,
    fontSize: 13,
    lineHeight: 20,
    marginBottom: 2
  },
  customerBlock: {
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: HAIRLINE,
    gap: 8
  },
  customerBlockTitle: {
    color: APP_TEXT,
    fontSize: 14,
    fontWeight: "800",
    marginBottom: 2
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8
  },
  detailLabel: {
    width: 98,
    color: APP_TEXT_MUTED,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: "600"
  },
  detailValue: {
    flex: 1,
    color: APP_TEXT,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: "600"
  },
  notesBox: {
    marginTop: 4,
    padding: 10,
    borderRadius: 8,
    backgroundColor: "rgba(0,0,0,0.25)",
    borderWidth: 1,
    borderColor: HAIRLINE
  },
  notesLabel: {
    color: APP_LIME,
    fontSize: 11,
    fontWeight: "700",
    marginBottom: 4
  },
  notesText: {
    color: APP_TEXT_MUTED,
    fontSize: 12,
    lineHeight: 18
  },
  detailsToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12
  },
  detailsToggleText: {
    color: APP_LIME,
    fontSize: 13,
    fontWeight: "700"
  },
  cardActions: {
    flexDirection: "row",
    gap: 10
  },
  editBox: { marginTop: 12, gap: 8 },
  editInput: {
    backgroundColor: "#2b2c2e",
    color: APP_TEXT,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  deleteBtn: {
    flex: 0.42,
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)"
  },
  deleteBtnText: {
    color: APP_TEXT,
    fontSize: 13,
    fontWeight: "700"
  },
  editBtn: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: "center",
    backgroundColor: "#000",
    borderWidth: 1,
    borderColor: "rgba(201,255,53,0.35)"
  },
  editBtnText: {
    color: APP_LIME,
    fontSize: 13,
    fontWeight: "800"
  },
  placeholderTab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    paddingBottom: 100
  },
  placeholderTitle: {
    color: APP_LIME,
    fontSize: 18,
    fontWeight: "700"
  },
  placeholderSub: {
    marginTop: 8,
    color: APP_TEXT_MUTED,
    fontSize: 13,
    textAlign: "center",
    lineHeight: 18
  },
  invHeroBanner: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 15,
    gap: 12
  },
  invBannerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10
  },
  invBannerKicker: {
    color: APP_LIME,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1
  },
  invBannerHeadline: {
    color: "#ffffff",
    fontSize: 17,
    fontWeight: "800",
    marginTop: 2
  },
  invBannerBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(18, 20, 18, 0.55)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.32)",
    alignItems: "center",
    justifyContent: "center"
  },
  invBannerStats: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(18, 20, 18, 0.45)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    paddingVertical: 10
  },
  invBannerStatItem: { flex: 1, alignItems: "center" },
  invBannerStatVal: { color: "#ffffff", fontSize: 17, fontWeight: "900" },
  invBannerStatLbl: { color: "#b7d4c0", fontSize: 11, fontWeight: "600", marginTop: 2 },
  invBannerDivider: { width: 1, height: 24, backgroundColor: "rgba(255,255,255,0.12)" },
  invFilterChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: HAIRLINE,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 8
  },
  invFilterChipActive: {
    backgroundColor: APP_LIME,
    borderColor: APP_LIME
  },
  invFilterChipText: { color: APP_TEXT, fontSize: 12, fontWeight: "700" },
  invFilterChipTextActive: { color: APP_TEXT_ON_LIME, fontWeight: "800" },
  invCard: {
    backgroundColor: CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 12,
    gap: 10
  },
  invRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  invThumb: {
    width: 84,
    height: 84,
    borderRadius: 14,
    backgroundColor: "#141814"
  },
  invRowCopy: {
    flex: 1,
    minWidth: 0,
    gap: 5
  },
  invRowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  invCardTitle: {
    flex: 1,
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "800"
  },
  invStatusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  invStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3
  },
  invStatusPillText: {
    fontSize: 10,
    fontWeight: "800"
  },
  invCardSub: {
    color: APP_TEXT_MUTED,
    fontSize: 12,
    fontWeight: "600"
  },
  invRowBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
    gap: 8
  },
  invPriceText: {
    color: APP_LIME,
    fontSize: 14,
    fontWeight: "900"
  },
  invActionIcons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6
  },
  invSmallBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: "#141714",
    borderWidth: 1,
    borderColor: HAIRLINE,
    alignItems: "center",
    justifyContent: "center"
  },
  invAvailChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.16)",
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5
  },
  invAvailChipText: {
    color: APP_TEXT,
    fontSize: 11,
    fontWeight: "700"
  },
  invEditChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.35)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  invEditChipText: {
    color: APP_LIME,
    fontSize: 11,
    fontWeight: "800"
  },
  invDelIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: "rgba(248, 113, 113, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(248, 113, 113, 0.3)",
    alignItems: "center",
    justifyContent: "center"
  },
  invDetailsBox: {
    backgroundColor: "#141714",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 12,
    gap: 7
  },
  invEditPanel: {
    backgroundColor: "#141714",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.25)",
    padding: 12,
    gap: 8
  },
  invEditFieldLabel: {
    color: APP_TEXT_MUTED,
    fontSize: 11,
    fontWeight: "700"
  },
  invDeleteBtn: {
    flex: 0.44,
    flexDirection: "row",
    gap: 6,
    borderRadius: 999,
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(248, 113, 113, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(248, 113, 113, 0.35)"
  },
  invDeleteBtnText: {
    color: "#fca5a5",
    fontSize: 13,
    fontWeight: "800"
  },
  invCancelBtnText: {
    color: APP_TEXT,
    fontSize: 13,
    fontWeight: "700"
  },
  invPrimaryBtn: {
    flex: 1,
    flexDirection: "row",
    gap: 6,
    borderRadius: 999,
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: APP_LIME
  },
  invPrimaryBtnText: {
    color: APP_TEXT_ON_LIME,
    fontSize: 13,
    fontWeight: "800"
  },
  invEmptyCard: {
    backgroundColor: CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: HAIRLINE,
    padding: 26,
    alignItems: "center",
    gap: 8
  },
  invEmptyIconCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.3)",
    alignItems: "center",
    justifyContent: "center"
  },
  invEmptyBtn: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10
  },
  invEmptyBtnText: {
    color: APP_TEXT_ON_LIME,
    fontSize: 13,
    fontWeight: "800"
  },
  bChipsScroll: { flexGrow: 0 },
  bChipsRow: { gap: 8, paddingRight: 8 },
  bStatusFilterChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: HAIRLINE,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  bStatusFilterText: { color: APP_TEXT, fontSize: 12, fontWeight: "700" },
  bStatusFilterTextActive: { color: "#121412", fontWeight: "800" },
  bSearchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: HAIRLINE,
    borderRadius: 12,
    paddingHorizontal: 12
  },
  bSearchInput: {
    flex: 1,
    color: APP_TEXT,
    fontSize: 13,
    paddingVertical: 10
  },
  bTypeChip: {
    backgroundColor: "#171A17",
    borderWidth: 1,
    borderColor: HAIRLINE,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6
  },
  bTypeChipActive: { backgroundColor: "rgba(201, 255, 53, 0.16)", borderColor: APP_LIME },
  bTypeChipText: { color: APP_TEXT_MUTED, fontSize: 11, fontWeight: "700" },
  bTypeChipTextActive: { color: APP_LIME },
  bFocusBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.35)",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  bFocusBannerText: { flex: 1, color: APP_TEXT, fontSize: 12, fontWeight: "700" },
  bFocusClearText: { color: APP_LIME, fontSize: 12, fontWeight: "800" },
  bEmptyCard: {
    backgroundColor: CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: HAIRLINE,
    padding: 26,
    alignItems: "center",
    gap: 8
  },
  bEmptyIconWell: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  bEmptyTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800", textAlign: "center" },
  bEmptySub: { color: APP_TEXT_MUTED, fontSize: 13, textAlign: "center", lineHeight: 19 },
  bEmptyResetBtn: {
    marginTop: 6,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8
  },
  bEmptyResetText: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "800" },
  bCard: {
    backgroundColor: CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: HAIRLINE,
    overflow: "hidden"
  },
  bCardHighlighted: {
    borderColor: APP_LIME,
    borderWidth: 1.5
  },
  bAccentBar: { height: 3, width: "100%" },
  bCardInner: { padding: 14, gap: 12 },
  bHighlightTag: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3
  },
  bHighlightTagText: { color: APP_TEXT_ON_LIME, fontSize: 10, fontWeight: "800" },
  bHeaderRow: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  bThumb: { width: 58, height: 58, borderRadius: 14, backgroundColor: "#252925" },
  bHeaderCopy: { flex: 1, minWidth: 0, gap: 4 },
  bHeaderTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  bTitle: { flex: 1, color: APP_TEXT, fontSize: 16, fontWeight: "800", lineHeight: 20 },
  bStatusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4
  },
  bStatusText: { fontSize: 11, fontWeight: "800" },
  bSubMetaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  bCategoryText: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600" },
  bDot: { color: APP_TEXT_MUTED, fontSize: 12 },
  bPriceText: { color: APP_LIME, fontSize: 12, fontWeight: "800" },
  bStatusDetail: { color: "#b6c2ba", fontSize: 11, fontWeight: "600" },
  bCustomerStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#141714",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 11,
    paddingVertical: 9
  },
  bAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(201, 255, 53, 0.16)",
    alignItems: "center",
    justifyContent: "center"
  },
  bAvatarText: { color: APP_LIME, fontSize: 12, fontWeight: "800" },
  bCustomerCopy: { flex: 1, minWidth: 0 },
  bCustomerName: { color: APP_TEXT, fontSize: 13, fontWeight: "700" },
  bCustomerSub: { color: APP_TEXT_MUTED, fontSize: 11, marginTop: 1 },
  bCustomerVerifiedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4
  },
  bCustomerVerifiedText: { color: APP_LIME, fontSize: 11, fontWeight: "800" },
  bInfoBox: {
    backgroundColor: "#141714",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 8
  },
  bInfoRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  bInfoLabel: { width: 64, color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600" },
  bInfoVal: { flex: 1, color: APP_TEXT, fontSize: 12, fontWeight: "700", lineHeight: 17 },
  bInfoDivider: { height: StyleSheet.hairlineWidth, backgroundColor: HAIRLINE },
  bExpandedBox: {
    backgroundColor: "#141714",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 11,
    gap: 7
  },
  bErrorText: { color: "#fca5a5", fontSize: 12, fontWeight: "600" },
  bConfirmBox: {
    backgroundColor: "#141714",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(201, 255, 53, 0.28)",
    padding: 12,
    gap: 10
  },
  bConfirmText: { color: APP_TEXT, fontSize: 13, fontWeight: "700", lineHeight: 18 },
  bActionRow: { flexDirection: "row", gap: 8 },
  bOutlineBtn: {
    flex: 0.4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center"
  },
  bOutlineBtnText: { color: APP_TEXT, fontSize: 13, fontWeight: "700" },
  bPrimaryBtn: {
    flex: 1,
    borderRadius: 10,
    backgroundColor: APP_LIME,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center"
  },
  bDangerFillBtn: { backgroundColor: "#dc2626" },
  bPrimaryBtnText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  bFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingTop: 2
  },
  bDetailsToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 2
  },
  bDetailsToggleText: { color: APP_LIME, fontSize: 12, fontWeight: "800" },
  bPendingActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  bRejectPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(248, 113, 113, 0.45)",
    backgroundColor: "rgba(248, 113, 113, 0.1)",
    paddingHorizontal: 12,
    paddingVertical: 7
  },
  bRejectPillText: { color: "#fca5a5", fontSize: 12, fontWeight: "800" },
  bApprovePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 999,
    backgroundColor: APP_LIME,
    paddingHorizontal: 14,
    paddingVertical: 7
  },
  bApprovePillText: { color: APP_TEXT_ON_LIME, fontSize: 12, fontWeight: "800" }
});
