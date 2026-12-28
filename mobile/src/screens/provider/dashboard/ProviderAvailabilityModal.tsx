import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  fetchProviderListingAvailability,
  saveProviderListingAvailability,
  type ProviderAvailabilityRule,
  type ProviderBlackout
} from "../../../services/api";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../../theme/appColors";
import { BookingDateField } from "../../rental/BookingDateField";
import { displayDateToIso, isoToDisplayDate } from "../../rental/rentalBookingTime";

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const SLOT_DURATIONS = [
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hr" },
  { minutes: 120, label: "2 hrs" }
] as const;

const TIME_OPTIONS_24H = Array.from({ length: 33 }, (_, i) => {
  const totalMinutes = 5 * 60 + i * 30;
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const mm = String(totalMinutes % 60).padStart(2, "0");
  return `${hh}:${mm}`;
});

function format24To12(value: string): string {
  const match = String(value || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return value || "06:00";
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return value;
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${period}`;
}

function toMinutes(value: string): number {
  const match = String(value || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

type TimePickerTarget = {
  ruleIndex: number;
  field: "startTime" | "endTime";
};

export function ProviderAvailabilityModal({
  listing,
  token,
  onClose,
  onSaved
}: {
  listing: { id: string; title: string; bookingMode?: "instant" | "request" } | null;
  token: string | null;
  onClose: () => void;
  onSaved: (listingId: string, bookingMode: "instant" | "request") => void;
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [bookingMode, setBookingMode] = useState<"instant" | "request">("request");
  const [weeklyRules, setWeeklyRules] = useState<ProviderAvailabilityRule[]>([]);
  const [blackouts, setBlackouts] = useState<ProviderBlackout[]>([]);
  const [blackoutStart, setBlackoutStart] = useState("");
  const [blackoutEnd, setBlackoutEnd] = useState("");
  const [blackoutReason, setBlackoutReason] = useState("");
  const [timePicker, setTimePicker] = useState<TimePickerTarget | null>(null);

  useEffect(() => {
    if (!listing || !token) return;
    let active = true;
    setLoading(true);
    setError("");
    setBookingMode(listing.bookingMode === "instant" ? "instant" : "request");
    void fetchProviderListingAvailability(token, listing.id)
      .then(({ availability }) => {
        if (!active) return;
        setBookingMode(availability.bookingMode === "instant" ? "instant" : "request");
        setWeeklyRules(Array.isArray(availability.weeklyRules) ? availability.weeklyRules : []);
        setBlackouts(Array.isArray(availability.blackouts) ? availability.blackouts : []);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load availability.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [listing, token]);

  const toggleDay = (weekday: number) => {
    setError("");
    const dayIndexes = weeklyRules
      .map((r, idx) => (r.weekday === weekday ? idx : -1))
      .filter((idx) => idx >= 0);

    if (dayIndexes.length === 0) {
      setWeeklyRules((prev) => [
        ...prev,
        { weekday, startTime: "06:00", endTime: "18:00", slotDurationMinutes: 60, enabled: true }
      ]);
      return;
    }
    const anyEnabled = dayIndexes.some((idx) => weeklyRules[idx]?.enabled);
    setWeeklyRules((prev) =>
      prev.map((rule, idx) => (dayIndexes.includes(idx) ? { ...rule, enabled: !anyEnabled } : rule))
    );
  };

  const addWindow = (weekday: number) => {
    setError("");
    setWeeklyRules((prev) => [
      ...prev,
      { weekday, startTime: "14:00", endTime: "18:00", slotDurationMinutes: 60, enabled: true }
    ]);
  };

  const updateRule = (ruleIndex: number, patch: Partial<ProviderAvailabilityRule>) => {
    setError("");
    setWeeklyRules((prev) => prev.map((rule, idx) => (idx === ruleIndex ? { ...rule, ...patch } : rule)));
  };

  const removeRule = (ruleIndex: number) => {
    setError("");
    setWeeklyRules((prev) => prev.filter((_, idx) => idx !== ruleIndex));
  };

  const addBlackout = () => {
    const startIso = displayDateToIso(blackoutStart);
    const endIso = displayDateToIso(blackoutEnd || blackoutStart);
    if (!startIso) {
      setError("Choose a start date to block.");
      return;
    }
    if (endIso < startIso) {
      setError("End date must be on or after start date.");
      return;
    }
    setError("");
    setBlackouts((prev) => [
      ...prev,
      {
        startDate: startIso,
        endDate: endIso,
        startTime: null,
        endTime: null,
        reason: blackoutReason.trim() || "Unavailable / Maintenance"
      }
    ]);
    setBlackoutStart("");
    setBlackoutEnd("");
    setBlackoutReason("");
  };

  const saveAll = async () => {
    if (!listing || !token || saving) return;
    for (const rule of weeklyRules) {
      if (!rule.enabled) continue;
      if (toMinutes(rule.endTime) <= toMinutes(rule.startTime)) {
        setError(`${WEEKDAY_NAMES[rule.weekday] || "Schedule"}: end time must be after start time.`);
        return;
      }
    }
    setSaving(true);
    setError("");
    try {
      const { availability } = await saveProviderListingAvailability(token, listing.id, {
        bookingMode,
        weeklyRules,
        blackouts
      });
      onSaved(listing.id, availability.bookingMode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save availability.");
    } finally {
      setSaving(false);
    }
  };

  const currentPickerRule = timePicker ? weeklyRules[timePicker.ruleIndex] : null;
  const currentPickerValue =
    currentPickerRule && timePicker ? currentPickerRule[timePicker.field] : "";

  return (
    <Modal visible={Boolean(listing)} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
        <View style={styles.header}>
          <Pressable style={styles.roundBtn} onPress={onClose} accessibilityLabel="Close availability">
            <Ionicons name="close" size={20} color={APP_TEXT} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {listing?.title || "Availability"}
            </Text>
            <Text style={styles.headerSub}>Booking mode, working hours &amp; blocked dates</Text>
          </View>
          <View style={styles.headerSpacer} />
        </View>

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={APP_LIME} />
            <Text style={styles.loadingText}>Loading availability...</Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>Booking mode</Text>
            <View style={styles.modeColumn}>
              <Pressable
                style={[styles.modeCard, bookingMode === "instant" ? styles.modeCardOn : null]}
                onPress={() => setBookingMode("instant")}
              >
                <View style={styles.modeHead}>
                  <Ionicons
                    name="flash"
                    size={18}
                    color={bookingMode === "instant" ? APP_LIME : APP_TEXT_MUTED}
                  />
                  <Text style={styles.modeTitle}>Instant Booking</Text>
                  <View style={[styles.radio, bookingMode === "instant" ? styles.radioOn : null]} />
                </View>
                <Text style={styles.modeSub}>
                  Farmers select open slots and pay immediately for instant confirmation — zero waiting.
                </Text>
              </Pressable>

              <Pressable
                style={[styles.modeCard, bookingMode === "request" ? styles.modeCardOn : null]}
                onPress={() => setBookingMode("request")}
              >
                <View style={styles.modeHead}>
                  <Ionicons
                    name="checkmark-done-outline"
                    size={18}
                    color={bookingMode === "request" ? APP_LIME : APP_TEXT_MUTED}
                  />
                  <Text style={styles.modeTitle}>Provider Approval</Text>
                  <View style={[styles.radio, bookingMode === "request" ? styles.radioOn : null]} />
                </View>
                <Text style={styles.modeSub}>
                  Slot holds for your review. After you approve, the farmer pays within 30 minutes.
                </Text>
              </Pressable>
            </View>

            <Text style={styles.sectionTitle}>Weekly working hours</Text>
            {WEEKDAY_NAMES.map((dayName, weekday) => {
              const dayEntries = weeklyRules
                .map((rule, idx) => ({ rule, idx }))
                .filter((item) => item.rule.weekday === weekday);
              const enabledEntries = dayEntries.filter((item) => item.rule.enabled);
              const isOpen = enabledEntries.length > 0;

              return (
                <View key={dayName} style={styles.dayCard}>
                  <View style={styles.dayHead}>
                    <View style={styles.dayTitleRow}>
                      <Pressable
                        style={[styles.togglePill, isOpen ? styles.togglePillOn : null]}
                        onPress={() => toggleDay(weekday)}
                      >
                        <Text style={[styles.toggleText, isOpen ? styles.toggleTextOn : null]}>
                          {isOpen ? "Open" : "Off"}
                        </Text>
                      </Pressable>
                      <Text style={styles.dayName}>{dayName}</Text>
                    </View>
                    {isOpen ? (
                      <Pressable style={styles.addWindowBtn} onPress={() => addWindow(weekday)}>
                        <Ionicons name="add" size={14} color={APP_LIME} />
                        <Text style={styles.addWindowText}>Add shift</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {enabledEntries.map(({ rule, idx }) => (
                    <View key={`rule-${weekday}-${idx}`} style={styles.ruleBox}>
                      <View style={styles.timeRow}>
                        <Pressable
                          style={styles.timeBtn}
                          onPress={() => setTimePicker({ ruleIndex: idx, field: "startTime" })}
                        >
                          <Text style={styles.timeLabel}>From</Text>
                          <Text style={styles.timeValue}>{format24To12(rule.startTime)}</Text>
                        </Pressable>
                        <Ionicons name="arrow-forward" size={14} color={APP_TEXT_MUTED} />
                        <Pressable
                          style={styles.timeBtn}
                          onPress={() => setTimePicker({ ruleIndex: idx, field: "endTime" })}
                        >
                          <Text style={styles.timeLabel}>To</Text>
                          <Text style={styles.timeValue}>{format24To12(rule.endTime)}</Text>
                        </Pressable>
                        {enabledEntries.length > 1 ? (
                          <Pressable style={styles.trashMini} onPress={() => removeRule(idx)} hitSlop={6}>
                            <Ionicons name="trash-outline" size={16} color="#fca5a5" />
                          </Pressable>
                        ) : null}
                      </View>

                      <View style={styles.durationRow}>
                        <Text style={styles.durationLabel}>Slot size</Text>
                        <View style={styles.durationChips}>
                          {SLOT_DURATIONS.map((opt) => {
                            const active = Number(rule.slotDurationMinutes) === opt.minutes;
                            return (
                              <Pressable
                                key={opt.minutes}
                                style={[styles.durationChip, active ? styles.durationChipOn : null]}
                                onPress={() => updateRule(idx, { slotDurationMinutes: opt.minutes })}
                              >
                                <Text style={[styles.durationChipText, active ? styles.durationChipTextOn : null]}>
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    </View>
                  ))}
                </View>
              );
            })}

            <Text style={styles.sectionTitle}>Blocked dates (service / holiday)</Text>
            <View style={styles.blackoutForm}>
              <View style={styles.blackoutDatesRow}>
                <View style={{ flex: 1 }}>
                  <BookingDateField plain dark label="From date" value={blackoutStart} onChange={setBlackoutStart} />
                </View>
                <View style={styles.dateDivider} />
                <View style={{ flex: 1 }}>
                  <BookingDateField plain dark label="To date" value={blackoutEnd} onChange={setBlackoutEnd} />
                </View>
              </View>
              <TextInput
                value={blackoutReason}
                onChangeText={setBlackoutReason}
                placeholder="Reason (e.g. Tractor servicing)"
                placeholderTextColor={APP_TEXT_MUTED}
                style={styles.reasonInput}
              />
              <Pressable style={styles.blockBtn} onPress={addBlackout}>
                <Ionicons name="ban-outline" size={15} color={APP_TEXT_ON_LIME} />
                <Text style={styles.blockBtnText}>Add blocked dates</Text>
              </Pressable>
            </View>

            {blackouts.map((block, index) => (
              <View key={`blk-${index}-${block.startDate}`} style={styles.blackoutItem}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.blackoutDates}>
                    {isoToDisplayDate(block.startDate)}
                    {block.endDate && block.endDate !== block.startDate
                      ? ` – ${isoToDisplayDate(block.endDate)}`
                      : ""}
                  </Text>
                  <Text style={styles.blackoutReasonText}>{block.reason || "Unavailable"}</Text>
                </View>
                <Pressable
                  style={styles.trashMini}
                  onPress={() => setBlackouts((prev) => prev.filter((_, i) => i !== index))}
                >
                  <Ionicons name="trash-outline" size={16} color="#fca5a5" />
                </Pressable>
              </View>
            ))}

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </ScrollView>
        )}

        <View style={styles.footer}>
          <Pressable style={styles.saveBtn} onPress={() => void saveAll()} disabled={saving || loading}>
            {saving ? (
              <ActivityIndicator color={APP_TEXT_ON_LIME} />
            ) : (
              <Text style={styles.saveBtnText}>Save Availability</Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>

      <Modal visible={Boolean(timePicker)} transparent animationType="fade" onRequestClose={() => setTimePicker(null)}>
        <Pressable style={styles.pickerBackdrop} onPress={() => setTimePicker(null)}>
          <Pressable style={styles.pickerSheet} onPress={() => undefined}>
            <Text style={styles.pickerTitle}>
              {timePicker?.field === "endTime" ? "Select end time" : "Select start time"}
            </Text>
            <ScrollView style={styles.pickerScroll} showsVerticalScrollIndicator={false}>
              {TIME_OPTIONS_24H.map((slot) => {
                const selected = slot === currentPickerValue;
                return (
                  <Pressable
                    key={slot}
                    style={[styles.pickerOption, selected ? styles.pickerOptionOn : null]}
                    onPress={() => {
                      if (timePicker) {
                        updateRule(timePicker.ruleIndex, { [timePicker.field]: slot });
                      }
                      setTimePicker(null);
                    }}
                  >
                    <Text style={[styles.pickerOptionText, selected ? styles.pickerOptionTextOn : null]}>
                      {format24To12(slot)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)"
  },
  roundBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#1B1F1B",
    alignItems: "center",
    justifyContent: "center"
  },
  headerCopy: { flex: 1 },
  headerTitle: { color: APP_TEXT, fontSize: 17, fontWeight: "800" },
  headerSub: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2 },
  headerSpacer: { width: 38 },
  centerBox: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  loadingText: { color: APP_TEXT_MUTED, fontSize: 13 },
  body: { padding: 16, paddingBottom: 28, gap: 12 },
  sectionTitle: { color: APP_TEXT, fontSize: 15, fontWeight: "800", marginTop: 6 },
  modeColumn: { gap: 10 },
  modeCard: {
    backgroundColor: "#1B1F1B",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    padding: 14,
    gap: 6
  },
  modeCardOn: {
    borderColor: APP_LIME,
    backgroundColor: "rgba(201, 255, 53, 0.08)"
  },
  modeHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  modeTitle: { flex: 1, color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  modeSub: { color: APP_TEXT_MUTED, fontSize: 12, lineHeight: 17 },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: "#6b7280" },
  radioOn: { borderColor: APP_LIME, backgroundColor: APP_LIME },
  dayCard: {
    backgroundColor: "#1B1F1B",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 12,
    gap: 10
  },
  dayHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  dayTitleRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  dayName: { color: APP_TEXT, fontSize: 14, fontWeight: "800" },
  togglePill: {
    minWidth: 52,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "#141714",
    alignItems: "center"
  },
  togglePillOn: { backgroundColor: APP_LIME, borderColor: APP_LIME },
  toggleText: { color: APP_TEXT_MUTED, fontSize: 11, fontWeight: "800" },
  toggleTextOn: { color: APP_TEXT_ON_LIME },
  addWindowBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(201, 255, 53, 0.12)"
  },
  addWindowText: { color: APP_LIME, fontSize: 11, fontWeight: "800" },
  ruleBox: {
    backgroundColor: "#141714",
    borderRadius: 12,
    padding: 10,
    gap: 10
  },
  timeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  timeBtn: {
    flex: 1,
    backgroundColor: "#1B1F1B",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 10,
    paddingVertical: 7
  },
  timeLabel: { color: APP_TEXT_MUTED, fontSize: 10, fontWeight: "700" },
  timeValue: { color: APP_TEXT, fontSize: 13, fontWeight: "800", marginTop: 2 },
  trashMini: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "rgba(248, 113, 113, 0.12)",
    alignItems: "center",
    justifyContent: "center"
  },
  durationRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  durationLabel: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600" },
  durationChips: { flexDirection: "row", gap: 6 },
  durationChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#1B1F1B"
  },
  durationChipOn: { backgroundColor: "rgba(201, 255, 53, 0.18)", borderColor: APP_LIME },
  durationChipText: { color: APP_TEXT_MUTED, fontSize: 11, fontWeight: "700" },
  durationChipTextOn: { color: APP_LIME },
  blackoutForm: {
    backgroundColor: "#1B1F1B",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 12,
    gap: 10
  },
  blackoutDatesRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#141714",
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 10
  },
  dateDivider: { width: 1, height: 28, backgroundColor: "rgba(255,255,255,0.12)", marginHorizontal: 10 },
  reasonInput: {
    backgroundColor: "#141714",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: APP_TEXT,
    fontSize: 13
  },
  blockBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    minHeight: 40
  },
  blockBtnText: { color: APP_TEXT_ON_LIME, fontSize: 13, fontWeight: "800" },
  blackoutItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#1B1F1B",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  blackoutDates: { color: APP_TEXT, fontSize: 13, fontWeight: "800" },
  blackoutReasonText: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2 },
  errorText: { color: "#fca5a5", fontSize: 13, fontWeight: "600", marginTop: 4 },
  footer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    backgroundColor: "#181B18"
  },
  saveBtn: {
    backgroundColor: APP_LIME,
    borderRadius: 999,
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center"
  },
  saveBtnText: { color: APP_TEXT_ON_LIME, fontSize: 15, fontWeight: "800" },
  pickerBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  pickerSheet: {
    backgroundColor: "#1B1F1B",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    maxHeight: "60%"
  },
  pickerTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800", marginBottom: 10 },
  pickerScroll: { maxHeight: 320 },
  pickerOption: { paddingVertical: 11, paddingHorizontal: 10, borderRadius: 10 },
  pickerOptionOn: { backgroundColor: "rgba(201, 255, 53, 0.14)" },
  pickerOptionText: { color: APP_TEXT, fontSize: 14, fontWeight: "600" },
  pickerOptionTextOn: { color: APP_LIME, fontWeight: "800" }
});
