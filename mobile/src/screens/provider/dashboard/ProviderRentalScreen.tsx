import React, { useCallback, useState } from "react";
import {
  Alert,
  Image,
  ImageSourcePropType,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import { ProviderChromeHeader } from "./ProviderChrome";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED } from "../../../theme/appColors";
import { useAuth } from "../../../auth/AuthContext";
import { fetchProviderBookings, decideProviderBooking, deleteProviderListing, updateProviderListing } from "../../../services/api";
import {
  getProviderBookings,
  getProviderListings,
  patchLocalListing,
  removeProviderListing,
  uploadLocalListings,
  type ProviderListingRecord
} from "../../../services/providerWorkflow";

const COVER_TRACTOR = require("../../../../assets/market/tractor-rental.png");
const COVER_EQUIPMENT = require("../../../../assets/market/new-equiptment.png");
const COVER_USED = require("../../../../assets/market/used-refurbished.png");
const COVER_DRONE = require("../../../../assets/market/drone-spraying.png");
const COVER_OPERATOR = require("../../../../assets/market/make_your_operator.png");
const COVER_CREW = require("../../../../assets/market/Book _a_ service.png");
const COVER_SOIL = require("../../../../assets/market/soiltest-kit.png");
const COVER_CROP = require("../../../../assets/market/crop.png");
const COVER_STORE = require("../../../../assets/market/greenhouse.png");

function coverFor(title: string, category: string, imageUri?: string): ImageSourcePropType {
  if (imageUri) return { uri: imageUri };
  const text = `${title} ${category}`.toLowerCase();
  if (text.includes("drone")) return COVER_DRONE;
  if (text.includes("driver") || text.includes("operator")) return COVER_OPERATOR;
  if (text.includes("labo") || text.includes("crew")) return COVER_CREW;
  if (text.includes("soil")) return COVER_SOIL;
  if (text.includes("transplant") || text.includes("paddy") || text.includes("land")) return COVER_CROP;
  if (text.includes("warehouse") || text.includes("storage")) return COVER_STORE;
  if (text.includes("used")) return COVER_USED;
  if (text.includes("pump") || text.includes("tool") || text.includes("equipment") || text.includes("rotavat") || text.includes("sprayer")) return COVER_EQUIPMENT;
  return COVER_TRACTOR;
}

const BG = "#303132";
const CARD = "#373838";
const HAIRLINE = "rgba(255,255,255,0.1)";

type RentalTab = "inventory" | "bookings" | "payments" | "reports";
type InventoryFilterKey = "listingType" | "status" | "location";
type BookingFilterKey = "bookingType" | "status" | "location";

type FilterConfigItem<K extends string> = {
  key: K;
  label: string;
  options: readonly string[];
};

const RENTAL_TABS: Array<{
  id: RentalTab;
  label: string;
  icon: ImageSourcePropType;
}> = [
  { id: "inventory", label: "Inventory", icon: require("../../../../assets/provider/rental/inventory.png") },
  { id: "bookings", label: "Bookings", icon: require("../../../../assets/provider/rental/bookings.png") },
  { id: "payments", label: "Payments", icon: require("../../../../assets/provider/rental/payments.png") },
  { id: "reports", label: "Reports", icon: require("../../../../assets/provider/rental/reports.png") }
];

const LISTING_TYPE_OPTIONS = ["All", "Equipment", "Machinery", "Drivers", "Labors", "Land", "Warehouse"] as const;
const STATUS_OPTIONS = ["All", "Available", "Waiting for approval", "Rejected", "Booked", "Under Maintenance", "Inactive"] as const;
const LOCATION_OPTIONS = ["All", "Hyderabad", "Vijayawada", "Guntur", "Warangal"] as const;

const INVENTORY_FILTER_CONFIG: Array<FilterConfigItem<InventoryFilterKey>> = [
  { key: "listingType", label: "Listing Type", options: LISTING_TYPE_OPTIONS },
  { key: "status", label: "Status", options: STATUS_OPTIONS },
  { key: "location", label: "Location", options: LOCATION_OPTIONS }
];

const BOOKING_TYPE_OPTIONS = ["All", "Equipment", "Machinery", "Drivers", "Labors", "Land", "Warehouse"] as const;
const BOOKING_STATUS_OPTIONS = ["All", "Pending", "Approved", "Rejected", "Completed"] as const;

const BOOKING_FILTER_CONFIG: Array<FilterConfigItem<BookingFilterKey>> = [
  { key: "bookingType", label: "Booking Type", options: BOOKING_TYPE_OPTIONS },
  { key: "status", label: "Status", options: BOOKING_STATUS_OPTIONS },
  { key: "location", label: "Location", options: LOCATION_OPTIONS }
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
};

type Booking = {
  id: string;
  title: string;
  category: string;
  location: string;
  bookingType: string;
  status: string;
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
type InventoryFilters = Record<InventoryFilterKey, string>;
type BookingFilters = Record<BookingFilterKey, string>;

function RentalTabBar({
  active,
  onChange
}: {
  active: RentalTab;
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
            <Image
              source={tab.icon}
              style={[styles.tabIcon, { tintColor: selected ? APP_LIME : APP_TEXT }]}
              resizeMode="contain"
            />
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

function FilterDropdown({
  label,
  value,
  options,
  open,
  onToggle,
  onSelect
}: {
  label: string;
  value: string;
  options: readonly string[];
  open: boolean;
  onToggle: () => void;
  onSelect: (val: string) => void;
}) {
  const display = value === "All" ? label : value;

  return (
    <View style={styles.filterWrap}>
      <Pressable style={[styles.filterChip, open && styles.filterChipOpen]} onPress={onToggle}>
        <Text style={[styles.filterText, open && styles.filterTextOpen]} numberOfLines={1}>
          {display}
        </Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={14} color={open ? APP_LIME : APP_TEXT_MUTED} />
      </Pressable>
      {open ? (
        <View style={styles.filterMenu}>
          {options.map((opt, index) => {
            const selected = value === opt;
            return (
              <Pressable
                key={opt}
                style={[styles.filterOption, index === options.length - 1 && styles.filterOptionLast]}
                onPress={() => onSelect(opt)}
              >
                <Text style={styles.filterOptionText}>{opt}</Text>
                <View style={[styles.radio, selected && styles.radioOn]}>
                  {selected ? <View style={styles.radioDot} /> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function FilterRow<K extends string>({
  config,
  filters,
  openFilter,
  onToggle,
  onSelect
}: {
  config: Array<FilterConfigItem<K>>;
  filters: Record<K, string>;
  openFilter: K | null;
  onToggle: (key: K) => void;
  onSelect: (key: K, value: string) => void;
}) {
  return (
    <View style={styles.filterRow}>
      {config.map((filter) => (
        <FilterDropdown
          key={filter.key}
          label={filter.label}
          value={filters[filter.key]}
          options={filter.options}
          open={openFilter === filter.key}
          onToggle={() => onToggle(filter.key)}
          onSelect={(val) => onSelect(filter.key, val)}
        />
      ))}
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

function DetailSection({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <View style={styles.detailSection}>
      <Text style={styles.detailSectionTitle}>{title}</Text>
      {items.map((item) => (
        <Text key={item} style={styles.detailBullet}>
          • {item}
        </Text>
      ))}
    </View>
  );
}

function InventoryListingCard({
  listing,
  onDelete,
  onSave
}: {
  listing: Listing;
  onDelete: (id: string) => Promise<void>;
  onSave: (id: string, title: string, dailyRate: string) => Promise<void>;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(listing.title);
  const [rate, setRate] = useState(listing.dailyRate ? String(listing.dailyRate) : "");
  const [busy, setBusy] = useState(false);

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
    <View style={styles.card}>
      <View style={styles.cardHero}>
        <Image
          source={coverFor(listing.title, listing.category, listing.imageUri)}
          style={styles.cardHeroImage}
          resizeMode="cover"
        />
        <View style={styles.statusBadge}>
          <Text style={styles.statusText}>{listing.status}</Text>
        </View>
      </View>

      <Text style={styles.cardTitle}>{listing.title}</Text>
      <Text style={styles.cardMeta}>
        <Text style={styles.cardMetaAccent}>{listing.category}</Text>
        <Text style={styles.cardMetaMuted}> | {listing.location}</Text>
      </Text>

      {detailsOpen ? (
        <>
          <Text style={styles.cardDesc}>{listing.expandedIntro}</Text>
          <DetailSection title="Equipment Details" items={listing.equipmentDetails} />
          <DetailSection title="Condition Verification" items={listing.conditions} />
          <DetailSection title="Pricing & Reach" items={listing.pricing} />
        </>
      ) : (
        <Text style={styles.cardDesc} numberOfLines={4}>
          {listing.description}
        </Text>
      )}

      <Pressable style={styles.detailsToggle} onPress={() => setDetailsOpen((v) => !v)}>
        <Text style={styles.detailsToggleText}>View Listing Details</Text>
        <Ionicons name={detailsOpen ? "chevron-up" : "chevron-down"} size={16} color={APP_LIME} />
      </Pressable>

      {editing ? (
        <View style={styles.editBox}>
          <TextInput style={styles.editInput} value={title} onChangeText={setTitle} placeholder="Listing name" placeholderTextColor={APP_TEXT_MUTED} />
          <TextInput
            style={styles.editInput}
            value={rate}
            onChangeText={setRate}
            placeholder="Rate"
            placeholderTextColor={APP_TEXT_MUTED}
            keyboardType="decimal-pad"
          />
          <View style={styles.cardActions}>
            <Pressable style={styles.deleteBtn} onPress={() => setEditing(false)} disabled={busy}>
              <Text style={styles.deleteBtnText}>Cancel</Text>
            </Pressable>
            <Pressable style={styles.editBtn} onPress={() => void save()} disabled={busy}>
              <Text style={styles.editBtnText}>{busy ? "Saving…" : "Save"}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.cardActions}>
          <Pressable style={styles.deleteBtn} onPress={remove}>
            <Text style={styles.deleteBtnText}>Delete</Text>
          </Pressable>
          <Pressable style={styles.editBtn} onPress={() => setEditing(true)}>
            <Text style={styles.editBtnText}>Edit Listing</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function BookingCard({
  booking,
  onDecide
}: {
  booking: Booking;
  onDecide: (id: string, status: "approved" | "rejected") => Promise<void>;
}) {
  const pending = booking.status === "Pending";
  const decide = (status: "approved" | "rejected") => {
    Alert.alert(status === "approved" ? "Approve booking" : "Reject booking", booking.title, [
      { text: "Cancel", style: "cancel" },
      {
        text: status === "approved" ? "Approve" : "Reject",
        style: status === "approved" ? "default" : "destructive",
        onPress: () => {
          void onDecide(booking.id, status).catch((error) => {
            Alert.alert("Could not update booking", error instanceof Error ? error.message : "The booking was not updated.");
          });
        }
      }
    ]);
  };
  return (
    <View style={styles.card}>
      <View style={styles.cardHero}>
        <Image
          source={coverFor(booking.title, booking.category, booking.imageUri)}
          style={styles.cardHeroImage}
          resizeMode="cover"
        />
        <View style={styles.statusBadge}>
          <Text style={styles.statusText}>{booking.badge}</Text>
        </View>
      </View>

      <Text style={styles.cardTitle}>{booking.title}</Text>
      <Text style={styles.cardMeta}>
        <Text style={styles.cardMetaAccent}>{booking.category}</Text>
        <Text style={styles.cardMetaMuted}> | {booking.location}</Text>
      </Text>

      <View style={styles.customerBlock}>
        <Text style={styles.customerBlockTitle}>Customer Details</Text>
        <CustomerDetailRow label="Name" value={booking.customerName} />
        {booking.customerPhone ? <CustomerDetailRow label="Phone" value={booking.customerPhone} /> : null}
        <CustomerDetailRow label="Booking Date" value={booking.bookingDate} />
        {booking.startTime ? (
          <CustomerDetailRow label="Timing" value={`${booking.startTime} – ${booking.endTime}`} />
        ) : null}
        {booking.duration ? <CustomerDetailRow label="Duration" value={booking.duration} /> : null}
        <CustomerDetailRow label="Pickup / Site" value={booking.pickupLocation} />
        <CustomerDetailRow label="Requested On" value={booking.requestedOn} />
        {booking.notes ? (
          <View style={styles.notesBox}>
            <Text style={styles.notesLabel}>Customer Note</Text>
            <Text style={styles.notesText}>{booking.notes}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.cardActions}>
        {pending ? (
          <>
            <Pressable style={styles.deleteBtn} onPress={() => decide("rejected")}>
              <Text style={styles.deleteBtnText}>Reject</Text>
            </Pressable>
            <Pressable style={styles.editBtn} onPress={() => decide("approved")}>
              <Text style={styles.editBtnText}>Approve</Text>
            </Pressable>
          </>
        ) : (
          <Text style={styles.cardDesc}>{booking.status}</Text>
        )}
      </View>
    </View>
  );
}

function matchesInventoryFilters(listing: Listing, filters: InventoryFilters) {
  if (filters.listingType !== "All" && listing.listingType !== filters.listingType) return false;
  if (filters.status !== "All" && listing.status !== filters.status) return false;
  if (filters.location !== "All" && listing.location !== filters.location) return false;
  return true;
}

function matchesBookingFilters(booking: Booking, filters: BookingFilters) {
  if (filters.bookingType !== "All" && booking.bookingType !== filters.bookingType) return false;
  if (filters.status !== "All" && booking.status !== filters.status) return false;
  if (filters.location !== "All" && booking.location !== filters.location) return false;
  return true;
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

function bookingStatusLabel(status?: string) {
  const value = String(status || "pending").trim().toLowerCase();
  if (value === "approved") return "Approved";
  if (value === "rejected") return "Rejected";
  if (value === "completed") return "Completed";
  return "Pending";
}

function moneyLabel(amount?: number, unit?: string) {
  if (!amount || amount <= 0) return "Rate not set";
  const value = `₹${Math.round(amount).toLocaleString("en-IN")}`;
  return unit ? `${value} / ${unit}` : value;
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
    rateUnit: row.rateUnit
  };
}

function InventoryTab({
  listings,
  onDelete,
  onSave
}: {
  listings: Listing[];
  onDelete: (id: string) => Promise<void>;
  onSave: (id: string, title: string, dailyRate: string) => Promise<void>;
}) {
  const [filters, setFilters] = useState<InventoryFilters>({
    listingType: "All",
    status: "All",
    location: "All"
  });
  const [openFilter, setOpenFilter] = useState<InventoryFilterKey | null>(null);

  const visibleListings = listings.filter((listing) => matchesInventoryFilters(listing, filters));

  return (
    <ScrollView
      style={styles.tabScroll}
      contentContainerStyle={styles.tabContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <FilterRow
        config={INVENTORY_FILTER_CONFIG}
        filters={filters}
        openFilter={openFilter}
        onToggle={(key) => setOpenFilter((current) => (current === key ? null : key))}
        onSelect={(key, value) => {
          setFilters((prev) => ({ ...prev, [key]: value }));
          setOpenFilter(null);
        }}
      />
      {visibleListings.length === 0 ? (
        <Text style={styles.placeholderSub}>Your rental listings will appear here after you publish one.</Text>
      ) : (
        visibleListings.map((listing) => (
          <InventoryListingCard key={listing.id} listing={listing} onDelete={onDelete} onSave={onSave} />
        ))
      )}
    </ScrollView>
  );
}

function BookingsTab({
  bookings,
  onDecide
}: {
  bookings: Booking[];
  onDecide: (id: string, status: "approved" | "rejected") => Promise<void>;
}) {
  const [filters, setFilters] = useState<BookingFilters>({
    bookingType: "All",
    status: "All",
    location: "All"
  });
  const [openFilter, setOpenFilter] = useState<BookingFilterKey | null>(null);

  const visibleBookings = bookings.filter((booking) => matchesBookingFilters(booking, filters));

  return (
    <ScrollView
      style={styles.tabScroll}
      contentContainerStyle={styles.tabContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <FilterRow
        config={BOOKING_FILTER_CONFIG}
        filters={filters}
        openFilter={openFilter}
        onToggle={(key) => setOpenFilter((current) => (current === key ? null : key))}
        onSelect={(key, value) => {
          setFilters((prev) => ({ ...prev, [key]: value }));
          setOpenFilter(null);
        }}
      />
      {visibleBookings.length === 0 ? (
        <Text style={styles.placeholderSub}>Customer bookings will appear here.</Text>
      ) : (
        visibleBookings.map((booking) => <BookingCard key={booking.id} booking={booking} onDecide={onDecide} />)
      )}
    </ScrollView>
  );
}

function RentalPlaceholderTab({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View style={styles.placeholderTab}>
      <Text style={styles.placeholderTitle}>{title}</Text>
      <Text style={styles.placeholderSub}>{subtitle}</Text>
    </View>
  );
}

function PaymentsTab({ bookings }: { bookings: Booking[] }) {
  if (!bookings.length) {
    return <RentalPlaceholderTab title="Payments" subtitle="Payments for your bookings will appear here." />;
  }
  return (
    <ScrollView style={styles.tabScroll} contentContainerStyle={styles.tabContent}>
      {bookings.map((row) => (
        <View key={row.id} style={styles.card}>
          <Text style={styles.cardTitle}>{row.title}</Text>
          <Text style={styles.cardMetaAccent}>{moneyLabel(row.amount, row.rateUnit)}</Text>
          <Text style={styles.cardDesc}>
            {row.customerName || "Customer"} · {row.bookingDate || "Date not set"}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

export function ProviderRentalScreen() {
  const { token } = useAuth();
  const [activeTab, setActiveTab] = useState<RentalTab>("inventory");
  const [inventory, setInventory] = useState<Listing[]>([]);
  const [liveBookings, setLiveBookings] = useState<Booking[]>([]);
  const [refreshing, setRefreshing] = useState(false);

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
        const status = bookingStatusLabel(booking.status);
        merged.push({
          id: key,
          title: booking.title,
          category: booking.category || "Booking",
          location: booking.location,
          bookingType: listingTypeFor(booking.category || "", booking.title),
          status,
          badge: status,
          customerName: booking.customerName || "Customer",
          customerPhone: booking.customerPhone || "",
          bookingDate: booking.date || "",
          startTime: "",
          endTime: "",
          duration: "",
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
    const label = bookingStatusLabel(status);
    setLiveBookings((rows) => rows.map((row) => (row.id === id ? { ...row, status: label, badge: label } : row)));
  };

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  return (
    <View style={styles.screen}>
      <ProviderChromeHeader />
      <Pressable style={styles.refreshBtn} onPress={() => void load()} disabled={refreshing}>
        <Text style={styles.refreshText}>{refreshing ? "Refreshing…" : "Refresh status"}</Text>
      </Pressable>
      <RentalTabBar active={activeTab} onChange={setActiveTab} />

      {activeTab === "inventory" ? <InventoryTab listings={inventory} onDelete={deleteListing} onSave={saveListing} /> : null}
      {activeTab === "bookings" ? <BookingsTab bookings={liveBookings} onDecide={decideBooking} /> : null}
      {activeTab === "payments" ? <PaymentsTab bookings={liveBookings} /> : null}
      {activeTab === "reports" ? (
        <RentalPlaceholderTab title="Reports" subtitle="Performance and rental reports will appear here." />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BG },
  refreshBtn: {
    alignSelf: "flex-end",
    marginRight: 16,
    marginTop: 8,
    paddingVertical: 6,
    paddingHorizontal: 10
  },
  refreshText: {
    color: APP_LIME,
    fontSize: 13,
    fontWeight: "700"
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
  }
});
