import { getServerNow } from "../../services/serverClock";

export function minutesLeft(iso?: string | null, now = getServerNow()): number | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (!Number.isFinite(ms)) return null;
  return Math.min(30, Math.max(0, Math.ceil(ms / 60000)));
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function isoToDisplayDate(iso: string): string {
  const clean = String(iso || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const parsed = new Date(`${clean}T00:00:00`);
    if (Number.isFinite(parsed.getTime())) {
      return parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
    }
  }
  return clean;
}

export function displayDateToIso(value: string): string {
  const clean = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const parsed = new Date(clean);
  if (!Number.isFinite(parsed.getTime())) return "";
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isSlotPast(dateIso: string, time: string, now = Date.now()): boolean {
  if (dateIso !== todayIso()) return false;
  const match = String(time || "").trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return false;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === "PM") hour += 12;
  const slotDate = new Date();
  slotDate.setHours(hour, Number(match[2]), 0, 0);
  return slotDate.getTime() <= now;
}

export function parseRentalNotificationPayload(rawText?: string | null): {
  message: string;
  bookingId: number | null;
} {
  const clean = String(rawText || "").trim();
  if (!clean) return { message: "", bookingId: null };
  if (clean.startsWith("{")) {
    try {
      const parsed = JSON.parse(clean) as {
        message?: string;
        text?: string;
        title?: string;
        bookingId?: number | string;
      };
      const id = Number(parsed?.bookingId);
      return {
        message: String(parsed?.message || parsed?.text || parsed?.title || "").trim(),
        bookingId: Number.isFinite(id) && id > 0 ? id : null
      };
    } catch {
      return { message: "", bookingId: null };
    }
  }
  return { message: clean, bookingId: null };
}
