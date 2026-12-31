import { useEffect, useMemo, useState } from "react";
import {
  fetchProviderListingAvailability,
  saveProviderListingAvailability,
  type ProviderAvailabilityRule,
  type ProviderBlackout,
  type ProviderListing
} from "../../api/providerKyc";
import { fetchRentalSlots } from "../../api/rentals";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

type ModalTab = "dates" | "weekly";

type BookedRange = {
  startMinutes: number;
  endMinutes: number;
};

type DaySlot = {
  startMinutes: number;
  endMinutes: number;
  label: string;
  endLabel: string;
  state: "open" | "blocked" | "booked";
  reason: string | null;
};

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseTimeToMinutes(value?: string | null): number | null {
  if (!value) return null;
  const text = String(value).trim();
  const m24 = text.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    const h = Number(m24[1]);
    const m = Number(m24[2]);
    if (h >= 0 && h <= 24 && m >= 0 && m < 60) return h * 60 + m;
  }
  const m12 = text.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (m12) {
    let h = Number(m12[1]);
    const m = Number(m12[2]);
    const ampm = m12[3].toUpperCase();
    if (ampm === "PM" && h < 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;
    return h * 60 + m;
  }
  return null;
}

function formatMinutesTo24h(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(minutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatMinutesToLabel(minutes: number): string {
  const total = Math.max(0, Math.min(24 * 60, Math.round(minutes)));
  const h24 = Math.floor(total / 60) % 24;
  const m = total % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function weekdayFromIsoDate(isoDate: string): number | null {
  const match = String(isoDate || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(dt.getTime()) ? null : dt.getUTCDay();
}

function blackoutStartMinutes(b: ProviderBlackout): number | null {
  if (b.startMinutes != null && Number.isFinite(Number(b.startMinutes))) return Number(b.startMinutes);
  return parseTimeToMinutes(b.startTime);
}

function blackoutEndMinutes(b: ProviderBlackout): number | null {
  if (b.endMinutes != null && Number.isFinite(Number(b.endMinutes))) return Number(b.endMinutes);
  return parseTimeToMinutes(b.endTime);
}

function isFullDayBlackout(b: ProviderBlackout): boolean {
  return blackoutStartMinutes(b) == null || blackoutEndMinutes(b) == null;
}

function rangesOverlap(s1: number, e1: number, s2: number, e2: number): boolean {
  return s1 < e2 && e1 > s2;
}

function formatBlackoutLabel(b: ProviderBlackout): string {
  const datePart = b.endDate && b.endDate !== b.startDate ? `${b.startDate} → ${b.endDate}` : b.startDate;
  const s = blackoutStartMinutes(b);
  const e = blackoutEndMinutes(b);
  if (s != null && e != null) {
    return `${datePart} · ${formatMinutesToLabel(s)} – ${formatMinutesToLabel(e)}`;
  }
  return `${datePart} · Full day`;
}

function normalizeBlackoutForSave(b: ProviderBlackout): ProviderBlackout {
  const s = blackoutStartMinutes(b);
  const e = blackoutEndMinutes(b);
  if (s != null && e != null && e > s) {
    return {
      startDate: b.startDate,
      endDate: b.endDate || b.startDate,
      startTime: formatMinutesTo24h(s),
      endTime: formatMinutesTo24h(e),
      startMinutes: s,
      endMinutes: e,
      reason: String(b.reason || "").trim()
    };
  }
  return {
    startDate: b.startDate,
    endDate: b.endDate || b.startDate,
    startTime: null,
    endTime: null,
    startMinutes: null,
    endMinutes: null,
    reason: String(b.reason || "").trim()
  };
}

export function ProviderAvailabilityModal({
  token,
  listing,
  onClose
}: {
  token: string;
  listing: ProviderListing;
  onClose: () => void;
}) {
  const [modalTab, setModalTab] = useState<ModalTab>("dates");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [bookingMode, setBookingMode] = useState<"instant" | "request">("instant");
  const [rules, setRules] = useState<ProviderAvailabilityRule[]>([]);
  const [blackouts, setBlackouts] = useState<ProviderBlackout[]>([]);

  const [selectedDate, setSelectedDate] = useState<string>(() => todayIso());
  const [dateReason, setDateReason] = useState("");
  const [bookedRanges, setBookedRanges] = useState<BookedRange[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState("");

  const [newBlackoutStart, setNewBlackoutStart] = useState("");
  const [newBlackoutEnd, setNewBlackoutEnd] = useState("");
  const [newBlackoutStartTime, setNewBlackoutStartTime] = useState("");
  const [newBlackoutEndTime, setNewBlackoutEndTime] = useState("");
  const [newBlackoutReason, setNewBlackoutReason] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setNotice("");
    setDirty(false);
    void fetchProviderListingAvailability(token, listing.id)
      .then(({ availability }) => {
        if (!active) return;
        setBookingMode(availability.bookingMode === "request" ? "request" : "instant");
        setRules(availability.weeklyRules || []);
        setBlackouts((availability.blackouts || []).map(normalizeBlackoutForSave));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load availability.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, listing.id]);

  const loadBookedRanges = (dateValue: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
      setBookedRanges([]);
      return () => {};
    }
    let active = true;
    setSlotsLoading(true);
    setSlotsError("");
    void fetchRentalSlots(token, listing.id, dateValue)
      .then((res) => {
        if (!active) return;
        const booked: BookedRange[] = [];
        for (const slot of res.slots || []) {
          if (!slot.available && String(slot.reason || "").trim().toLowerCase() === "already booked") {
            const s = slot.startMinutes ?? parseTimeToMinutes(slot.startTime || slot.time);
            const e = slot.endMinutes ?? parseTimeToMinutes(slot.endTime);
            if (s != null && e != null && e > s) booked.push({ startMinutes: s, endMinutes: e });
          }
        }
        setBookedRanges(booked);
      })
      .catch((err) => {
        if (!active) return;
        setBookedRanges([]);
        setSlotsError(err instanceof Error ? err.message : "Could not load existing bookings for this date.");
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  };

  useEffect(() => {
    return loadBookedRanges(selectedDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, listing.id, selectedDate]);

  const markDirty = () => {
    setDirty(true);
    setNotice("");
    setError("");
  };

  const fullDayBlackoutForSelected = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) return null;
    return (
      blackouts.find(
        (b) => selectedDate >= b.startDate && selectedDate <= (b.endDate || b.startDate) && isFullDayBlackout(b)
      ) || null
    );
  }, [blackouts, selectedDate]);

  const isMultiDayFullBlock = Boolean(
    fullDayBlackoutForSelected &&
      fullDayBlackoutForSelected.endDate &&
      fullDayBlackoutForSelected.endDate !== fullDayBlackoutForSelected.startDate
  );

  const daySlots = useMemo<DaySlot[]>(() => {
    const weekday = weekdayFromIsoDate(selectedDate);
    if (weekday == null) return [];
    const dayRules = rules.filter((r) => r.enabled && Number(r.weekday) === weekday);
    const out: DaySlot[] = [];
    const seen = new Set<string>();
    for (const rule of dayRules) {
      const ruleStart = rule.startMinutes != null ? Number(rule.startMinutes) : parseTimeToMinutes(rule.startTime);
      const ruleEnd = rule.endMinutes != null ? Number(rule.endMinutes) : parseTimeToMinutes(rule.endTime);
      if (ruleStart == null || ruleEnd == null || ruleEnd <= ruleStart) continue;
      const step = Math.max(30, Number(rule.slotDurationMinutes) || 60);
      for (let s = ruleStart; s + step <= ruleEnd; s += step) {
        const e = s + step;
        const key = `${s}-${e}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const booked = bookedRanges.some((br) => rangesOverlap(s, e, br.startMinutes, br.endMinutes));
        const blocking = blackouts.find((b) => {
          if (selectedDate < b.startDate || selectedDate > (b.endDate || b.startDate)) return false;
          const bs = blackoutStartMinutes(b);
          const be = blackoutEndMinutes(b);
          if (bs == null || be == null) return true;
          return rangesOverlap(s, e, bs, be);
        });
        out.push({
          startMinutes: s,
          endMinutes: e,
          label: formatMinutesToLabel(s),
          endLabel: formatMinutesToLabel(e),
          state: booked ? "booked" : blocking ? "blocked" : "open",
          reason: booked ? "Already booked" : blocking ? blocking.reason || "Unavailable" : null
        });
      }
    }
    out.sort((a, b) => a.startMinutes - b.startMinutes);
    return out;
  }, [rules, blackouts, bookedRanges, selectedDate]);

  const slotCounts = useMemo(() => {
    let open = 0;
    let blocked = 0;
    let booked = 0;
    for (const slot of daySlots) {
      if (slot.state === "open") open += 1;
      else if (slot.state === "blocked") blocked += 1;
      else booked += 1;
    }
    return { open, blocked, booked };
  }, [daySlots]);

  const toggleFullDay = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) return;
    if (fullDayBlackoutForSelected) {
      if (isMultiDayFullBlock) {
        setError(
          `This date is part of a multi-day block (${fullDayBlackoutForSelected.startDate} → ${fullDayBlackoutForSelected.endDate}). Remove that range below to reopen.`
        );
        return;
      }
      setBlackouts((prev) =>
        prev.filter(
          (b) =>
            !(
              b.startDate === selectedDate &&
              (b.endDate || b.startDate) === selectedDate &&
              isFullDayBlackout(b)
            )
        )
      );
      markDirty();
      return;
    }
    const reason = dateReason.trim() || "Unavailable";
    setBlackouts((prev) => [
      ...prev.filter((b) => !(b.startDate === selectedDate && (b.endDate || b.startDate) === selectedDate)),
      {
        startDate: selectedDate,
        endDate: selectedDate,
        startTime: null,
        endTime: null,
        startMinutes: null,
        endMinutes: null,
        reason
      }
    ]);
    markDirty();
  };

  const toggleSlot = (slot: DaySlot) => {
    if (slot.state === "booked") return;
    if (fullDayBlackoutForSelected) {
      setError(
        isMultiDayFullBlock
          ? `This date is inside a multi-day block (${fullDayBlackoutForSelected.startDate} → ${fullDayBlackoutForSelected.endDate}). Remove that range below to edit slots.`
          : "This whole day is blocked. Click \"Unblock full day\" first to open individual slots."
      );
      return;
    }
    if (slot.state === "open") {
      const reason = dateReason.trim() || "Unavailable";
      setBlackouts((prev) => [
        ...prev,
        {
          startDate: selectedDate,
          endDate: selectedDate,
          startTime: formatMinutesTo24h(slot.startMinutes),
          endTime: formatMinutesTo24h(slot.endMinutes),
          startMinutes: slot.startMinutes,
          endMinutes: slot.endMinutes,
          reason
        }
      ]);
      markDirty();
      return;
    }

    // Slot is currently blocked by a time-specific blackout: remove/split overlapping blackout(s) on this date.
    const nextBlackouts: ProviderBlackout[] = [];
    for (const b of blackouts) {
      const endDate = b.endDate || b.startDate;
      if (selectedDate < b.startDate || selectedDate > endDate) {
        nextBlackouts.push(b);
        continue;
      }
      const bs = blackoutStartMinutes(b);
      const be = blackoutEndMinutes(b);
      if (bs == null || be == null || !rangesOverlap(slot.startMinutes, slot.endMinutes, bs, be)) {
        nextBlackouts.push(b);
        continue;
      }
      // If it spans multiple dates, preserve untouched dates before and after.
      if (b.startDate < selectedDate) {
        const prevDay = new Date(`${selectedDate}T00:00:00Z`);
        prevDay.setUTCDate(prevDay.getUTCDate() - 1);
        nextBlackouts.push({ ...b, endDate: prevDay.toISOString().slice(0, 10) });
      }
      if (endDate > selectedDate) {
        const nextDay = new Date(`${selectedDate}T00:00:00Z`);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);
        nextBlackouts.push({ ...b, startDate: nextDay.toISOString().slice(0, 10) });
      }
      if (bs < slot.startMinutes) {
        nextBlackouts.push({
          ...b,
          startDate: selectedDate,
          endDate: selectedDate,
          startMinutes: bs,
          endMinutes: slot.startMinutes,
          startTime: formatMinutesTo24h(bs),
          endTime: formatMinutesTo24h(slot.startMinutes)
        });
      }
      if (be > slot.endMinutes) {
        nextBlackouts.push({
          ...b,
          startDate: selectedDate,
          endDate: selectedDate,
          startMinutes: slot.endMinutes,
          endMinutes: be,
          startTime: formatMinutesTo24h(slot.endMinutes),
          endTime: formatMinutesTo24h(be)
        });
      }
    }
    setBlackouts(nextBlackouts);
    markDirty();
  };

  const toggleWeekday = (weekday: number) => {
    setRules((prev) => {
      const hasDay = prev.some((r) => r.weekday === weekday);
      if (!hasDay) {
        return [...prev, { weekday, startTime: "06:00", endTime: "18:00", slotDurationMinutes: 60, enabled: true }];
      }
      const anyEnabled = prev.some((r) => r.weekday === weekday && r.enabled);
      return prev.map((r) => (r.weekday === weekday ? { ...r, enabled: !anyEnabled } : r));
    });
    markDirty();
  };

  const addTimeWindow = (weekday: number) => {
    setRules((prev) => [
      ...prev,
      { weekday, startTime: "14:00", endTime: "18:00", slotDurationMinutes: 60, enabled: true }
    ]);
    markDirty();
  };

  const updateRule = (index: number, patch: Partial<ProviderAvailabilityRule>) => {
    setRules((prev) =>
      prev.map((r, i) => {
        if (i !== index) return r;
        const next = { ...r, ...patch };
        if (patch.startTime !== undefined) next.startMinutes = parseTimeToMinutes(patch.startTime) ?? undefined;
        if (patch.endTime !== undefined) next.endMinutes = parseTimeToMinutes(patch.endTime) ?? undefined;
        return next;
      })
    );
    markDirty();
  };

  const removeRule = (index: number) => {
    setRules((prev) => prev.filter((_, i) => i !== index));
    markDirty();
  };

  const addBlackout = () => {
    if (!newBlackoutStart) return;
    const endDate = newBlackoutEnd && newBlackoutEnd >= newBlackoutStart ? newBlackoutEnd : newBlackoutStart;
    const hasStartTime = Boolean(newBlackoutStartTime);
    const hasEndTime = Boolean(newBlackoutEndTime);
    if (hasStartTime !== hasEndTime) {
      setError("Enter both start and end time to block specific hours, or leave both empty for full day.");
      return;
    }
    const sm = hasStartTime ? parseTimeToMinutes(newBlackoutStartTime) : null;
    const em = hasEndTime ? parseTimeToMinutes(newBlackoutEndTime) : null;
    if (sm != null && em != null && em <= sm) {
      setError("End time must be after start time.");
      return;
    }
    setBlackouts((prev) => [
      ...prev,
      {
        startDate: newBlackoutStart,
        endDate,
        startTime: sm != null ? formatMinutesTo24h(sm) : null,
        endTime: em != null ? formatMinutesTo24h(em) : null,
        startMinutes: sm,
        endMinutes: em,
        reason: newBlackoutReason.trim() || "Maintenance"
      }
    ]);
    setNewBlackoutStart("");
    setNewBlackoutEnd("");
    setNewBlackoutStartTime("");
    setNewBlackoutEndTime("");
    setNewBlackoutReason("");
    markDirty();
  };

  const removeBlackout = (index: number) => {
    setBlackouts((prev) => prev.filter((_, i) => i !== index));
    markDirty();
  };

  const saveAvailability = async () => {
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const { availability } = await saveProviderListingAvailability(token, listing.id, {
        bookingMode,
        weeklyRules: rules,
        blackouts: blackouts.map(normalizeBlackoutForSave)
      });
      setBookingMode(availability.bookingMode);
      setRules(availability.weeklyRules || []);
      setBlackouts((availability.blackouts || []).map(normalizeBlackoutForSave));
      setDirty(false);
      setNotice("Availability saved. Customers will see these updated slots right away.");
      loadBookedRanges(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save availability.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="provider-avail-modal" role="dialog" aria-modal="true" aria-label="Availability setup">
      <div className="provider-avail-modal__panel">
        <header className="provider-avail-modal__head">
          <div>
            <strong>Availability &amp; slots</strong>
            <small>{listing.title} · {listing.category} · {listing.channel}</small>
          </div>
          <button type="button" className="provider-btn--ghost" onClick={onClose}>Close</button>
        </header>

        <div className="provider-avail-tabs" role="tablist" aria-label="Availability sections">
          <button
            type="button"
            role="tab"
            aria-selected={modalTab === "dates"}
            className={modalTab === "dates" ? "is-active" : ""}
            onClick={() => setModalTab("dates")}
          >
            Manage Dates &amp; Slots
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={modalTab === "weekly"}
            className={modalTab === "weekly" ? "is-active" : ""}
            onClick={() => setModalTab("weekly")}
          >
            Weekly Hours &amp; Mode
          </button>
        </div>

        {loading ? (
          <p className="provider-note">Loading availability…</p>
        ) : modalTab === "dates" ? (
          <>
            <div className="provider-avail-section">
              <div className="provider-avail-datebar">
                <label className="provider-avail-field">
                  <span>Select date</span>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => {
                      setSelectedDate(e.target.value);
                      setError("");
                    }}
                  />
                </label>
                <label className="provider-avail-field provider-avail-field--reason">
                  <span>Reason when blocking (optional)</span>
                  <input
                    type="text"
                    value={dateReason}
                    onChange={(e) => setDateReason(e.target.value)}
                    placeholder="e.g. Busy, Personal, Maintenance"
                    maxLength={120}
                  />
                </label>
                <button
                  type="button"
                  className={fullDayBlackoutForSelected ? "provider-avail-daybtn is-blocked" : "provider-avail-daybtn"}
                  onClick={toggleFullDay}
                  disabled={!selectedDate}
                >
                  {fullDayBlackoutForSelected ? "Unblock full day" : "Block full day"}
                </button>
              </div>

              {fullDayBlackoutForSelected ? (
                <p className="provider-avail-banner is-blocked">
                  {isMultiDayFullBlock
                    ? `Whole day blocked as part of ${fullDayBlackoutForSelected.startDate} → ${fullDayBlackoutForSelected.endDate} (${fullDayBlackoutForSelected.reason || "Unavailable"}).`
                    : `Whole day blocked (${fullDayBlackoutForSelected.reason || "Unavailable"}). Click "Unblock full day" to reopen slots.`}
                </p>
              ) : null}

              <div className="provider-avail-legend">
                <span><i className="is-open" /> Open ({slotCounts.open})</span>
                <span><i className="is-blocked" /> Blocked ({slotCounts.blocked})</span>
                <span><i className="is-booked" /> Booked ({slotCounts.booked})</span>
                <small>Tap any Open or Blocked slot to switch it</small>
              </div>

              {slotsError ? <p className="provider-error">{slotsError}</p> : null}

              {slotsLoading ? (
                <p className="provider-note">Checking existing bookings…</p>
              ) : daySlots.length === 0 ? (
                <p className="provider-note">
                  This weekday is currently set to off in <strong>Weekly Hours &amp; Mode</strong>. Enable it there to open slots.
                </p>
              ) : (
                <div className="provider-avail-slotgrid">
                  {daySlots.map((slot) => (
                    <button
                      key={`${slot.startMinutes}-${slot.endMinutes}`}
                      type="button"
                      className={`provider-avail-slot is-${slot.state}`}
                      disabled={slot.state === "booked"}
                      onClick={() => toggleSlot(slot)}
                      title={
                        slot.state === "booked"
                          ? "Booked by a customer — cannot block"
                          : slot.state === "blocked"
                          ? `${slot.reason || "Blocked"} — click to reopen`
                          : "Available — click to block"
                      }
                    >
                      <strong>{slot.label}</strong>
                      <span>{slot.endLabel}</span>
                      <em>
                        {slot.state === "booked"
                          ? "Booked"
                          : slot.state === "blocked"
                          ? slot.reason || "Blocked"
                          : "Open"}
                      </em>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="provider-avail-section">
              <h3>Block a date range or custom hours</h3>
              <div className="provider-avail-blackout-form provider-avail-blackout-form--extended">
                <input type="date" value={newBlackoutStart} onChange={(e) => setNewBlackoutStart(e.target.value)} aria-label="Start date" />
                <input type="date" value={newBlackoutEnd} min={newBlackoutStart} onChange={(e) => setNewBlackoutEnd(e.target.value)} aria-label="End date" />
                <input type="time" value={newBlackoutStartTime} onChange={(e) => setNewBlackoutStartTime(e.target.value)} aria-label="Start time (optional)" />
                <input type="time" value={newBlackoutEndTime} onChange={(e) => setNewBlackoutEndTime(e.target.value)} aria-label="End time (optional)" />
                <input type="text" value={newBlackoutReason} onChange={(e) => setNewBlackoutReason(e.target.value)} placeholder="Reason (e.g. Maintenance)" />
                <button type="button" onClick={addBlackout} disabled={!newBlackoutStart}>Block</button>
              </div>
              <small className="provider-avail-hint">Leave start/end time empty to block the whole day.</small>
              {blackouts.length > 0 ? (
                <ul className="provider-avail-blackouts">
                  {blackouts.map((b, idx) => (
                    <li key={`${b.startDate}-${b.endDate}-${b.startTime ?? "all"}-${idx}`}>
                      <span>
                        <strong>{formatBlackoutLabel(b)}</strong>
                        {" · "}
                        {b.reason || "Unavailable"}
                      </span>
                      <button type="button" className="provider-btn--danger" onClick={() => removeBlackout(idx)}>Remove</button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="provider-note">No blocked dates or slots set yet.</p>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="provider-avail-section">
              <h3>Booking mode</h3>
              <div className="provider-avail-modes">
                <button
                  type="button"
                  className={bookingMode === "instant" ? "is-active" : ""}
                  onClick={() => {
                    setBookingMode("instant");
                    markDirty();
                  }}
                >
                  <strong>Instant Booking</strong>
                  <small>Farmer pays &amp; confirms automatically</small>
                </button>
                <button
                  type="button"
                  className={bookingMode === "request" ? "is-active" : ""}
                  onClick={() => {
                    setBookingMode("request");
                    markDirty();
                  }}
                >
                  <strong>Request Booking</strong>
                  <small>You approve before farmer pays</small>
                </button>
              </div>
            </div>

            <div className="provider-avail-section">
              <h3>Recurring weekly availability</h3>
              <div className="provider-avail-days">
                {WEEKDAYS.map((dayLabel, dayIdx) => {
                  const dayRules = rules
                    .map((rule, index) => ({ rule, index }))
                    .filter((item) => item.rule.weekday === dayIdx);
                  const enabled = dayRules.some((item) => item.rule.enabled);
                  return (
                    <div key={dayLabel} className={`provider-avail-day${enabled ? " is-enabled" : ""}`}>
                      <div className="provider-avail-day__head">
                        <label>
                          <input type="checkbox" checked={enabled} onChange={() => toggleWeekday(dayIdx)} />
                          <strong>{dayLabel}</strong>
                        </label>
                        {enabled ? (
                          <button type="button" className="provider-avail-add" onClick={() => addTimeWindow(dayIdx)}>+ Slot window</button>
                        ) : <small>Unavailable</small>}
                      </div>
                      {enabled ? (
                        <div className="provider-avail-windows">
                          {dayRules.filter((item) => item.rule.enabled).map(({ rule, index }) => (
                            <div key={index} className="provider-avail-window">
                              <input type="time" value={rule.startTime} onChange={(e) => updateRule(index, { startTime: e.target.value })} />
                              <span>to</span>
                              <input type="time" value={rule.endTime} onChange={(e) => updateRule(index, { endTime: e.target.value })} />
                              <select value={rule.slotDurationMinutes} onChange={(e) => updateRule(index, { slotDurationMinutes: Number(e.target.value) })}>
                                <option value={30}>30 min slots</option>
                                <option value={60}>60 min slots</option>
                                <option value={120}>2 hr slots</option>
                              </select>
                              {dayRules.filter((item) => item.rule.enabled).length > 1 ? (
                                <button type="button" className="provider-btn--danger" onClick={() => removeRule(index)}>×</button>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {error ? <p className="provider-error">{error}</p> : null}
        {notice ? <p className="provider-note provider-avail-notice">{notice}</p> : null}

        <footer className="provider-avail-footer">
          <small className={dirty ? "is-dirty" : ""}>
            {dirty ? "Unsaved changes — click Save availability to update." : "All changes saved."}
          </small>
          <div className="provider-card__actions">
            <button type="button" className="provider-btn--ghost" onClick={onClose}>Close</button>
            <button type="button" disabled={loading || saving} onClick={() => void saveAvailability()}>
              {saving ? "Saving…" : "Save availability"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
