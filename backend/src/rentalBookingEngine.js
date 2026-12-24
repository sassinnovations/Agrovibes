/**
 * CropVibe Rental Booking Engine
 *
 * Supports:
 * - Provider recurring weekly availability, multiple time windows per day, and blackout/maintenance periods
 * - Instant Booking (default) and Request Booking (provider approval) modes
 * - Atomic multi-equipment cart reservation inside a PostgreSQL transaction with row-level locking
 *   and database-level overlap protection
 * - Configurable temporary slot reservation window (RENTAL_RESERVATION_MINUTES, default 15 min)
 * - Automatic expiry of unpaid reservations + delayed-payment conflict detection & refund initiation
 *
 * Booking statuses & slot behaviour:
 *   reserved        → Temporarily reserved at checkout (blocked for others)
 *   held            → Request Booking: awaiting provider approval (blocked for others)
 *   payment_pending → Request Booking: approved, awaiting payment (blocked for others)
 *   confirmed       → Payment verified server-side (permanently booked)
 *   expired         → Reservation/payment window lapsed (released automatically)
 *   payment_failed  → Payment failed (released once resolved)
 *   cancelled       → Cancelled (released)
 *   rejected        → Provider declined Request Booking (released)
 *   refund_required → Delayed payment arrived after expiry & slot was taken by someone else
 */

const crypto = require("crypto");

const HOLD_HOURS = 24;
const PAYMENT_MINUTES = 30;

function getReservationMinutes() {
  const raw = Number(process.env.RENTAL_RESERVATION_MINUTES || 15);
  if (!Number.isFinite(raw)) return 15;
  return Math.min(60, Math.max(5, Math.round(raw)));
}

const SLOT_TIMES = [
  "6:00 AM",
  "7:00 AM",
  "8:00 AM",
  "9:00 AM",
  "10:00 AM",
  "11:00 AM",
  "12:00 PM",
  "1:00 PM",
  "2:00 PM",
  "3:00 PM",
  "4:00 PM",
  "5:00 PM",
  "6:00 PM"
];

const ACTIVE_SLOT_STATUSES = [
  "reserved",
  "held",
  "payment_pending",
  "confirmed",
  "pending",
  "approved"
];

const DEFAULT_WEEKLY_RULES = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  startMinutes: 360, // 06:00
  endMinutes: 1080, // 18:00
  slotDurationMinutes: 60,
  enabled: true
}));

let bookingsSchemaReady = false;

function parseRate(value) {
  const n = Number(String(value ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseTimeToMinutes(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const m24 = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    const h = Number(m24[1]);
    const m = Number(m24[2]);
    if (h >= 0 && h <= 24 && m >= 0 && m < 60 && !(h === 24 && m > 0)) {
      return h * 60 + m;
    }
    return null;
  }
  const m12 = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (m12) {
    let h = Number(m12[1]);
    const m = Number(m12[2]);
    if (h < 1 || h > 12 || m < 0 || m >= 60) return null;
    h %= 12;
    if (m12[3].toUpperCase() === "PM") h += 12;
    return h * 60 + m;
  }
  return null;
}

function formatMinutesToLabel(minutes) {
  const total = Math.max(0, Math.min(1440, Math.round(Number(minutes) || 0)));
  const h24 = Math.floor(total / 60) % 24;
  const m = total % 60;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

function formatMinutesTo24h(minutes) {
  const total = Math.max(0, Math.min(1440, Math.round(Number(minutes) || 0)));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function generateBookingCode() {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `CV-${y}${m}${d}-${rand}`;
}

function calculateRentalPrice(dailyRate, rateUnit, durationMinutes) {
  const rate = parseRate(dailyRate);
  if (rate < 1) return { amount: 0, pricingMode: "flat", durationHours: 0 };
  const hours = Math.max(0.5, Number((durationMinutes / 60).toFixed(2)));
  const unit = String(rateUnit || "").trim().toLowerCase();
  if (unit.includes("hour") || unit === "hr" || unit === "hrs") {
    return {
      amount: Math.max(1, Math.round(rate * hours * 100) / 100),
      pricingMode: "hourly",
      durationHours: hours
    };
  }
  return {
    amount: Math.round(rate * 100) / 100,
    pricingMode: "flat",
    durationHours: hours
  };
}

function weekdayFromIsoDate(isoDate) {
  const m = String(isoDate || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (
    d.getFullYear() !== Number(m[1]) ||
    d.getMonth() !== Number(m[2]) - 1 ||
    d.getDate() !== Number(m[3])
  ) {
    return null;
  }
  return d.getDay();
}

function bookingSelectColumns() {
  return `
    id,
    booking_code AS "bookingCode",
    checkout_group_id AS "checkoutGroupId",
    listing_id AS "listingId",
    title,
    category,
    location,
    booking_date AS "date",
    booking_time AS "time",
    start_minutes AS "startMinutes",
    end_minutes AS "endMinutes",
    duration_hours AS "durationHours",
    booking_mode AS "bookingMode",
    note,
    status,
    amount,
    hold_expires_at AS "holdExpiresAt",
    reservation_expires_at AS "reservationExpiresAt",
    payment_due_at AS "paymentDueAt",
    payu_txnid AS "payuTxnId",
    provider_user_id AS "providerUserId",
    confirmed_at AS "confirmedAt",
    cancelled_at AS "cancelledAt",
    created_at AS "createdAt"
  `;
}

async function ensureRentalBookingsSchema(query, ensureLearnUsersTable) {
  if (bookingsSchemaReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS rental_bookings (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      listing_id TEXT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      booking_date TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS booking_time TEXT NOT NULL DEFAULT ''`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS amount NUMERIC`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS payment_due_at TIMESTAMPTZ`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS payu_txnid TEXT NOT NULL DEFAULT ''`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS provider_user_id INT`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS booking_code TEXT NOT NULL DEFAULT ''`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS checkout_group_id TEXT NOT NULL DEFAULT ''`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS start_minutes INT`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS end_minutes INT`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS duration_hours NUMERIC`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS reservation_expires_at TIMESTAMPTZ`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS booking_mode TEXT NOT NULL DEFAULT 'instant'`);
  await query(`ALTER TABLE rental_bookings ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ`);

  // Provider listing booking mode + availability + blackouts
  try {
    await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS booking_mode TEXT NOT NULL DEFAULT 'instant'`);
  } catch {
    // provider_listings may not exist yet on first boot; ensured before use.
  }

  await query(
    `
    CREATE TABLE IF NOT EXISTS provider_listing_availability (
      id SERIAL PRIMARY KEY,
      listing_id INT NOT NULL,
      weekday INT NOT NULL,
      start_minutes INT NOT NULL,
      end_minutes INT NOT NULL,
      slot_duration_minutes INT NOT NULL DEFAULT 60,
      enabled BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );

  await query(
    `
    CREATE TABLE IF NOT EXISTS provider_listing_blackouts (
      id SERIAL PRIMARY KEY,
      listing_id INT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      start_minutes INT,
      end_minutes INT,
      reason TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );

  await query(
    `
    CREATE TABLE IF NOT EXISTS rental_refund_requests (
      id SERIAL PRIMARY KEY,
      booking_id INT,
      checkout_group_id TEXT NOT NULL DEFAULT '',
      user_id INT NOT NULL,
      payu_txnid TEXT NOT NULL,
      mihpayid TEXT NOT NULL DEFAULT '',
      amount NUMERIC NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'initiated',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );

  try {
    await query(
      `CREATE INDEX IF NOT EXISTS idx_rental_bookings_listing_date_status ON rental_bookings (listing_id, booking_date, status)`
    );
  } catch {
    // Ignore on engines without IF NOT EXISTS index support.
  }

  // Database-level overlap protection on real PostgreSQL (gracefully skipped on pg-mem).
  try {
    await query(`CREATE EXTENSION IF NOT EXISTS btree_gist`);
    await query(
      `
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'rental_bookings_no_overlap'
        ) THEN
          ALTER TABLE rental_bookings
          ADD CONSTRAINT rental_bookings_no_overlap
          EXCLUDE USING gist (
            listing_id WITH =,
            booking_date WITH =,
            int4range(start_minutes, end_minutes, '[)') WITH &&
          )
          WHERE (
            status IN ('reserved', 'held', 'payment_pending', 'confirmed', 'pending', 'approved')
            AND start_minutes IS NOT NULL
            AND end_minutes IS NOT NULL
            AND end_minutes > start_minutes
          );
        END IF;
      END $$;
      `
    );
  } catch {
    // pg-mem or restricted DB role; row-level FOR UPDATE locking in transactions still prevents overlaps.
  }

  bookingsSchemaReady = true;
}

async function withTransaction(pool, fn) {
  if (!pool || typeof pool.connect !== "function") {
    throw new Error("Database pool is required for transactions.");
  }
  const client = await pool.connect();
  const txQuery = (text, params = []) => client.query(text, params);
  try {
    await client.query("BEGIN");
    const result = await fn(txQuery);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback errors if connection already failed.
    }
    throw error;
  } finally {
    client.release();
  }
}

async function expireStaleBookings(query) {
  await query(
    `
    UPDATE rental_bookings
    SET status = 'expired'
    WHERE status = 'held'
      AND hold_expires_at IS NOT NULL
      AND hold_expires_at < NOW()
    `
  );
  await query(
    `
    UPDATE rental_bookings
    SET status = 'expired'
    WHERE status IN ('payment_pending', 'reserved')
      AND COALESCE(reservation_expires_at, payment_due_at) IS NOT NULL
      AND COALESCE(reservation_expires_at, payment_due_at) < NOW()
    `
  );
}

async function getListingAvailability(query, listingId) {
  const idNum = Number(listingId);
  let bookingMode = "instant";
  if (Number.isFinite(idNum) && idNum > 0) {
    try {
      const l = await query(`SELECT booking_mode AS "bookingMode" FROM provider_listings WHERE id = $1 LIMIT 1`, [idNum]);
      if (l.rows[0]?.bookingMode === "request") bookingMode = "request";
    } catch {
      // Ignore if column not yet added.
    }
  }
  const rulesRes = await query(
    `
    SELECT
      id,
      weekday,
      start_minutes AS "startMinutes",
      end_minutes AS "endMinutes",
      slot_duration_minutes AS "slotDurationMinutes",
      enabled
    FROM provider_listing_availability
    WHERE listing_id = $1
    ORDER BY weekday ASC, start_minutes ASC
    `,
    [Number.isFinite(idNum) ? idNum : -1]
  );
  const blackoutsRes = await query(
    `
    SELECT
      id,
      start_date AS "startDate",
      end_date AS "endDate",
      start_minutes AS "startMinutes",
      end_minutes AS "endMinutes",
      reason
    FROM provider_listing_blackouts
    WHERE listing_id = $1
    ORDER BY start_date ASC, id ASC
    `,
    [Number.isFinite(idNum) ? idNum : -1]
  );
  const hasCustomRules = rulesRes.rows.length > 0;
  const weeklyRules = hasCustomRules
    ? rulesRes.rows.map((r) => ({
        id: r.id,
        weekday: Number(r.weekday),
        startMinutes: Number(r.startMinutes),
        endMinutes: Number(r.endMinutes),
        startTime: formatMinutesTo24h(r.startMinutes),
        endTime: formatMinutesTo24h(r.endMinutes),
        slotDurationMinutes: Number(r.slotDurationMinutes) || 60,
        enabled: Boolean(r.enabled)
      }))
    : DEFAULT_WEEKLY_RULES.map((r) => ({
        ...r,
        startTime: formatMinutesTo24h(r.startMinutes),
        endTime: formatMinutesTo24h(r.endMinutes)
      }));

  const blackouts = blackoutsRes.rows.map((b) => ({
    id: b.id,
    startDate: String(b.startDate || ""),
    endDate: String(b.endDate || ""),
    startMinutes: b.startMinutes == null ? null : Number(b.startMinutes),
    endMinutes: b.endMinutes == null ? null : Number(b.endMinutes),
    startTime: b.startMinutes == null ? null : formatMinutesTo24h(b.startMinutes),
    endTime: b.endMinutes == null ? null : formatMinutesTo24h(b.endMinutes),
    reason: String(b.reason || "")
  }));

  return {
    listingId: idNum,
    bookingMode,
    hasCustomRules,
    weeklyRules,
    blackouts
  };
}

async function saveListingAvailability(query, { listingId, providerUserId, bookingMode, weeklyRules, blackouts }) {
  const idNum = Number(listingId);
  if (!Number.isFinite(idNum) || idNum <= 0) {
    const err = new Error("Invalid listing");
    err.status = 400;
    throw err;
  }
  const owner = await query(`SELECT id, user_id AS "userId" FROM provider_listings WHERE id = $1 LIMIT 1`, [idNum]);
  if (!owner.rows[0] || Number(owner.rows[0].userId) !== Number(providerUserId)) {
    const err = new Error("Listing not found");
    err.status = 404;
    throw err;
  }

  const normalizedMode = String(bookingMode || "instant").toLowerCase() === "request" ? "request" : "instant";
  try {
    await query(`UPDATE provider_listings SET booking_mode = $2 WHERE id = $1`, [idNum, normalizedMode]);
  } catch {
    // Ignore if column not yet added.
  }

  if (Array.isArray(weeklyRules)) {
    await query(`DELETE FROM provider_listing_availability WHERE listing_id = $1`, [idNum]);
    for (const rule of weeklyRules) {
      const weekday = Number(rule.weekday);
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) continue;
      const startMinutes =
        rule.startMinutes != null ? Number(rule.startMinutes) : parseTimeToMinutes(rule.startTime);
      const endMinutes =
        rule.endMinutes != null ? Number(rule.endMinutes) : parseTimeToMinutes(rule.endTime);
      if (startMinutes == null || endMinutes == null || endMinutes <= startMinutes) continue;
      const slotDurationMinutes = Math.min(240, Math.max(30, Number(rule.slotDurationMinutes) || 60));
      const enabled = rule.enabled !== false;
      await query(
        `
        INSERT INTO provider_listing_availability (listing_id, weekday, start_minutes, end_minutes, slot_duration_minutes, enabled)
        VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [idNum, weekday, startMinutes, endMinutes, slotDurationMinutes, enabled]
      );
    }
  }

  if (Array.isArray(blackouts)) {
    await query(`DELETE FROM provider_listing_blackouts WHERE listing_id = $1`, [idNum]);
    for (const b of blackouts) {
      const startDate = String(b.startDate || "").trim().slice(0, 10);
      const endDate = String(b.endDate || startDate).trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) continue;
      if (endDate < startDate) continue;
      const startMinutes = b.startTime ? parseTimeToMinutes(b.startTime) : b.startMinutes ?? null;
      const endMinutes = b.endTime ? parseTimeToMinutes(b.endTime) : b.endMinutes ?? null;
      const reason = String(b.reason || "").trim().slice(0, 160);
      await query(
        `
        INSERT INTO provider_listing_blackouts (listing_id, start_date, end_date, start_minutes, end_minutes, reason)
        VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [idNum, startDate, endDate, startMinutes, endMinutes, reason]
      );
    }
  }

  return getListingAvailability(query, idNum);
}

async function listActiveBookingsForDate(query, listingId, bookingDate) {
  const result = await query(
    `
    SELECT
      id,
      booking_time AS time,
      start_minutes AS "startMinutes",
      end_minutes AS "endMinutes",
      status
    FROM rental_bookings
    WHERE listing_id = $1
      AND booking_date = $2
      AND status = ANY($3::text[])
    `,
    [String(listingId), String(bookingDate), ACTIVE_SLOT_STATUSES]
  );
  return result.rows.map((row) => {
    let s = row.startMinutes != null ? Number(row.startMinutes) : null;
    let e = row.endMinutes != null ? Number(row.endMinutes) : null;
    if ((s == null || e == null) && row.time) {
      const range = String(row.time).split(/\s*[-–]\s*/);
      if (range.length === 2) {
        s = parseTimeToMinutes(range[0]);
        e = parseTimeToMinutes(range[1]);
      } else {
        s = parseTimeToMinutes(row.time);
        e = s != null ? s + 60 : null;
      }
    }
    return { id: row.id, startMinutes: s, endMinutes: e, status: row.status };
  });
}

function rangesOverlap(s1, e1, s2, e2) {
  if (s1 == null || e1 == null || s2 == null || e2 == null) return false;
  return s1 < e2 && e1 > s2;
}

function isRangeBlockedByBlackout(bookingDate, startMinutes, endMinutes, blackouts) {
  for (const b of blackouts || []) {
    if (bookingDate >= b.startDate && bookingDate <= b.endDate) {
      if (b.startMinutes == null || b.endMinutes == null) {
        return b.reason || "Blocked for maintenance";
      }
      if (rangesOverlap(startMinutes, endMinutes, b.startMinutes, b.endMinutes)) {
        return b.reason || "Blocked for maintenance";
      }
    }
  }
  return null;
}

function isRangeCoveredByWeeklyRules(weekday, startMinutes, endMinutes, weeklyRules) {
  const dayRules = (weeklyRules || []).filter((r) => r.enabled && Number(r.weekday) === Number(weekday));
  if (!dayRules.length) return false;
  return dayRules.some((r) => startMinutes >= r.startMinutes && endMinutes <= r.endMinutes);
}

async function getAvailableSlots(query, listingId, bookingDate) {
  await expireStaleBookings(query);
  const weekday = weekdayFromIsoDate(bookingDate);
  const availability = await getListingAvailability(query, listingId);
  const activeBookings = await listActiveBookingsForDate(query, listingId, bookingDate);

  const dayRules =
    weekday == null
      ? []
      : availability.weeklyRules.filter((r) => r.enabled && Number(r.weekday) === weekday);

  const slots = [];
  const seen = new Set();
  for (const rule of dayRules) {
    const step = Math.max(30, Number(rule.slotDurationMinutes) || 60);
    for (let s = rule.startMinutes; s + step <= rule.endMinutes; s += step) {
      const e = s + step;
      const key = `${s}-${e}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const blackoutReason = isRangeBlockedByBlackout(bookingDate, s, e, availability.blackouts);
      const booked = activeBookings.some((b) => rangesOverlap(s, e, b.startMinutes, b.endMinutes));
      slots.push({
        time: formatMinutesToLabel(s),
        startTime: formatMinutesToLabel(s),
        endTime: formatMinutesToLabel(e),
        startMinutes: s,
        endMinutes: e,
        available: !blackoutReason && !booked,
        reason: blackoutReason ? blackoutReason : booked ? "Already booked" : null
      });
    }
  }
  slots.sort((a, b) => a.startMinutes - b.startMinutes);
  return slots;
}

/**
 * Atomic multi-equipment cart reservation inside a single PostgreSQL transaction.
 * Reserves ALL items together or NONE if any item conflicts.
 */
async function reserveCartCheckout(pool, { userId, items, location, note }) {
  if (!Array.isArray(items) || items.length === 0) {
    const err = new Error("Your cart is empty.");
    err.status = 400;
    throw err;
  }
  const reservationMinutes = getReservationMinutes();
  const reservationExpiresAt = new Date(Date.now() + reservationMinutes * 60 * 1000);
  const checkoutGroupId = `grp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;

  return withTransaction(pool, async (txQuery) => {
    await expireStaleBookings(txQuery);

    // Lock listings in deterministic sorted order to prevent deadlocks across concurrent checkouts.
    const uniqueListingIds = [...new Set(items.map((item) => String(item.listingId || "").trim()).filter(Boolean))].sort();
    const listingMap = new Map();
    for (const lid of uniqueListingIds) {
      const res = await txQuery(
        `
        SELECT
          id,
          user_id AS "providerUserId",
          title,
          category,
          daily_rate AS "dailyRate",
          rate_unit AS "rateUnit",
          status,
          COALESCE(booking_mode, 'instant') AS "bookingMode"
        FROM provider_listings
        WHERE id::text = $1
        FOR UPDATE
        `,
        [lid]
      );
      if (res.rows[0]) listingMap.set(lid, res.rows[0]);
    }

    const conflicts = [];
    const prepared = [];

    for (let idx = 0; idx < items.length; idx += 1) {
      const raw = items[idx] || {};
      const listingId = String(raw.listingId || "").trim();
      const date = String(raw.date || "").trim().slice(0, 10);
      const listing = listingMap.get(listingId);

      if (!listing) {
        conflicts.push({ index: idx, listingId, message: "Equipment listing not found." });
        continue;
      }
      if (String(listing.status || "").toLowerCase() !== "approved") {
        conflicts.push({ index: idx, listingId, title: listing.title, message: `${listing.title} is no longer available.` });
        continue;
      }
      const providerUserId = Number(listing.providerUserId) || 0;
      if (providerUserId === userId) {
        conflicts.push({ index: idx, listingId, title: listing.title, message: `You cannot book your own listing (${listing.title}).` });
        continue;
      }
      const weekday = weekdayFromIsoDate(date);
      if (weekday == null) {
        conflicts.push({ index: idx, listingId, title: listing.title, message: `Choose a valid rental date for ${listing.title}.` });
        continue;
      }

      const startMinutes =
        raw.startMinutes != null ? Number(raw.startMinutes) : parseTimeToMinutes(raw.startTime || raw.time);
      let endMinutes =
        raw.endMinutes != null ? Number(raw.endMinutes) : parseTimeToMinutes(raw.endTime);
      if (startMinutes != null && endMinutes == null) {
        endMinutes = startMinutes + 60;
      }
      if (startMinutes == null || endMinutes == null || endMinutes <= startMinutes) {
        conflicts.push({ index: idx, listingId, title: listing.title, message: `Choose a valid start and end time for ${listing.title}.` });
        continue;
      }

      const availability = await getListingAvailability(txQuery, listingId);
      if (!isRangeCoveredByWeeklyRules(weekday, startMinutes, endMinutes, availability.weeklyRules)) {
        conflicts.push({
          index: idx,
          listingId,
          title: listing.title,
          message: `${listing.title} is not available during ${formatMinutesToLabel(startMinutes)} – ${formatMinutesToLabel(endMinutes)} on ${date}.`
        });
        continue;
      }
      const blackoutReason = isRangeBlockedByBlackout(date, startMinutes, endMinutes, availability.blackouts);
      if (blackoutReason) {
        conflicts.push({
          index: idx,
          listingId,
          title: listing.title,
          message: `${listing.title} is unavailable on ${date}: ${blackoutReason}.`
        });
        continue;
      }

      // Check overlap with other items in this same cart
      const selfOverlap = prepared.some(
        (p) => p.listingId === listingId && p.date === date && rangesOverlap(startMinutes, endMinutes, p.startMinutes, p.endMinutes)
      );
      if (selfOverlap) {
        conflicts.push({
          index: idx,
          listingId,
          title: listing.title,
          message: `Duplicate or overlapping time selected for ${listing.title} on ${date}.`
        });
        continue;
      }

      // Check overlap with active DB bookings
      const active = await listActiveBookingsForDate(txQuery, listingId, date);
      const dbOverlap = active.some((b) => rangesOverlap(startMinutes, endMinutes, b.startMinutes, b.endMinutes));
      if (dbOverlap) {
        conflicts.push({
          index: idx,
          listingId,
          title: listing.title,
          message: `${listing.title} (${formatMinutesToLabel(startMinutes)} – ${formatMinutesToLabel(endMinutes)} on ${date}) was just reserved by another farmer.`
        });
        continue;
      }

      const pricing = calculateRentalPrice(listing.dailyRate, listing.rateUnit, endMinutes - startMinutes);
      if (pricing.amount < 1) {
        conflicts.push({
          index: idx,
          listingId,
          title: listing.title,
          message: `${listing.title} needs a valid rate before checkout.`
        });
        continue;
      }

      prepared.push({
        listingId,
        providerUserId,
        title: String(listing.title || "").slice(0, 180),
        category: String(listing.category || "").slice(0, 80),
        date,
        startMinutes,
        endMinutes,
        bookingTime: `${formatMinutesToLabel(startMinutes)} - ${formatMinutesToLabel(endMinutes)}`,
        durationHours: pricing.durationHours,
        amount: pricing.amount,
        bookingMode: String(listing.bookingMode || "instant").toLowerCase() === "request" ? "request" : "instant"
      });
    }

    if (conflicts.length > 0) {
      const err = new Error(conflicts[0].message || "One or more items in your cart are no longer available.");
      err.status = 409;
      err.conflicts = conflicts;
      throw err;
    }

    const bookings = [];
    let totalAmount = 0;
    for (const item of prepared) {
      const bookingCode = generateBookingCode();
      const inserted = await txQuery(
        `
        INSERT INTO rental_bookings (
          user_id, booking_code, checkout_group_id, listing_id, title, category, location,
          booking_date, booking_time, start_minutes, end_minutes, duration_hours, booking_mode,
          note, status, amount, reservation_expires_at, payment_due_at, provider_user_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'reserved', $15, $16, $16, $17)
        RETURNING ${bookingSelectColumns()}
        `,
        [
          userId,
          bookingCode,
          checkoutGroupId,
          item.listingId,
          item.title,
          item.category,
          String(location || "").trim().slice(0, 80),
          item.date,
          item.bookingTime,
          item.startMinutes,
          item.endMinutes,
          item.durationHours,
          item.bookingMode,
          String(note || "").trim().slice(0, 500),
          item.amount,
          reservationExpiresAt.toISOString(),
          item.providerUserId || null
        ]
      );
      bookings.push(inserted.rows[0]);
      totalAmount += Number(item.amount) || 0;
    }

    return {
      checkoutGroupId,
      bookings,
      totalAmount: Math.round(totalAmount * 100) / 100,
      reservationExpiresAt: reservationExpiresAt.toISOString(),
      reservationMinutes
    };
  });
}

async function createHeldBooking(query, {
  userId,
  listingId,
  location,
  bookingDate,
  bookingTime,
  startTime,
  endTime,
  note
}) {
  await expireStaleBookings(query);
  const listing = await query(
    `
    SELECT
      id,
      user_id AS "providerUserId",
      title,
      category,
      daily_rate AS "dailyRate",
      rate_unit AS "rateUnit",
      status
    FROM provider_listings
    WHERE id::text = $1
    LIMIT 1
    `,
    [String(listingId)]
  );
  const row = listing.rows[0];
  if (!row) {
    const err = new Error("Listing not found.");
    err.status = 404;
    throw err;
  }
  if (String(row.status || "").toLowerCase() !== "approved") {
    const err = new Error("This listing is not available to book.");
    err.status = 400;
    throw err;
  }
  const providerUserId = Number(row.providerUserId) || 0;
  if (providerUserId === userId) {
    const err = new Error("You cannot book your own listing.");
    err.status = 400;
    throw err;
  }
  const startMinutes = parseTimeToMinutes(startTime || bookingTime);
  const endMinutes = endTime ? parseTimeToMinutes(endTime) : startMinutes != null ? startMinutes + 60 : null;
  if (startMinutes == null || endMinutes == null || endMinutes <= startMinutes) {
    const err = new Error("Choose a valid time slot.");
    err.status = 400;
    throw err;
  }
  const date = String(bookingDate || "").trim().slice(0, 40);
  const weekday = weekdayFromIsoDate(date);
  if (weekday == null) {
    const err = new Error("Choose a booking date.");
    err.status = 400;
    throw err;
  }
  const availability = await getListingAvailability(query, listingId);
  if (!isRangeCoveredByWeeklyRules(weekday, startMinutes, endMinutes, availability.weeklyRules)) {
    const err = new Error("That time slot is outside the provider's available hours.");
    err.status = 400;
    throw err;
  }
  const blackoutReason = isRangeBlockedByBlackout(date, startMinutes, endMinutes, availability.blackouts);
  if (blackoutReason) {
    const err = new Error(`Unavailable on ${date}: ${blackoutReason}.`);
    err.status = 409;
    throw err;
  }
  const active = await listActiveBookingsForDate(query, listingId, date);
  if (active.some((b) => rangesOverlap(startMinutes, endMinutes, b.startMinutes, b.endMinutes))) {
    const err = new Error("That time slot is no longer available.");
    err.status = 409;
    throw err;
  }
  const pricing = calculateRentalPrice(row.dailyRate, row.rateUnit, endMinutes - startMinutes);
  if (pricing.amount < 1) {
    const err = new Error("This listing needs a rate before it can be booked.");
    err.status = 400;
    throw err;
  }
  const holdExpiresAt = new Date(Date.now() + HOLD_HOURS * 60 * 60 * 1000);
  const label = endTime
    ? `${formatMinutesToLabel(startMinutes)} - ${formatMinutesToLabel(endMinutes)}`
    : formatMinutesToLabel(startMinutes);
  const inserted = await query(
    `
    INSERT INTO rental_bookings (
      user_id, booking_code, listing_id, title, category, location, booking_date, booking_time,
      start_minutes, end_minutes, duration_hours, booking_mode,
      note, status, amount, hold_expires_at, provider_user_id
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'request', $12, 'held', $13, $14, $15)
    RETURNING ${bookingSelectColumns()}
    `,
    [
      userId,
      generateBookingCode(),
      String(listingId),
      String(row.title || "").slice(0, 180),
      String(row.category || "").slice(0, 80),
      String(location || "").trim().slice(0, 80),
      date,
      label,
      startMinutes,
      endMinutes,
      pricing.durationHours,
      String(note || "").trim().slice(0, 500),
      pricing.amount,
      holdExpiresAt.toISOString(),
      providerUserId || null
    ]
  );
  return {
    booking: inserted.rows[0],
    providerUserId,
    listingTitle: row.title
  };
}

async function decideHeldBooking(query, { bookingId, providerUserId, status }) {
  await expireStaleBookings(query);
  const found = await query(
    `
    SELECT
      b.id,
      b.user_id AS "customerId",
      b.title,
      b.status,
      b.amount,
      b.hold_expires_at AS "holdExpiresAt"
    FROM rental_bookings b
    WHERE b.id = $1
      AND (
        b.provider_user_id = $2
        OR EXISTS (
          SELECT 1 FROM provider_listings l
          WHERE l.user_id = $2
            AND (
              NULLIF(b.listing_id, '') = l.id::text
              OR lower(b.title) = lower(l.title)
            )
        )
      )
    LIMIT 1
    `,
    [bookingId, providerUserId]
  );
  const row = found.rows[0];
  if (!row) {
    const err = new Error("Booking not found");
    err.status = 404;
    throw err;
  }
  const current = String(row.status || "").toLowerCase();
  if (current !== "held" && current !== "pending") {
    const err = new Error("This booking is no longer waiting for a decision.");
    err.status = 400;
    throw err;
  }
  if (status === "rejected") {
    const updated = await query(
      `UPDATE rental_bookings SET status = 'rejected', payment_due_at = NULL WHERE id = $1 RETURNING ${bookingSelectColumns()}`,
      [bookingId]
    );
    return { booking: updated.rows[0], customerId: row.customerId, title: row.title, next: "rejected" };
  }
  const paymentDueAt = new Date(Date.now() + PAYMENT_MINUTES * 60 * 1000);
  const updated = await query(
    `
    UPDATE rental_bookings
    SET status = 'payment_pending', payment_due_at = $2, hold_expires_at = NULL
    WHERE id = $1
    RETURNING ${bookingSelectColumns()}
    `,
    [bookingId, paymentDueAt.toISOString()]
  );
  return {
    booking: updated.rows[0],
    customerId: row.customerId,
    title: row.title,
    next: "payment_pending",
    paymentDueAt,
    amount: Number(row.amount) || 0
  };
}

async function getPayableBooking(query, { bookingId, userId }) {
  await expireStaleBookings(query);
  const found = await query(
    `
    SELECT ${bookingSelectColumns()}
    FROM rental_bookings
    WHERE id = $1 AND user_id = $2
    LIMIT 1
    `,
    [bookingId, userId]
  );
  const booking = found.rows[0];
  if (!booking) {
    const err = new Error("Booking not found");
    err.status = 404;
    throw err;
  }
  const st = String(booking.status || "").toLowerCase();
  if (st !== "payment_pending" && st !== "reserved") {
    const err = new Error("This booking is not waiting for payment.");
    err.status = 400;
    throw err;
  }
  const dueIso = booking.reservationExpiresAt || booking.paymentDueAt;
  if (dueIso && new Date(dueIso).getTime() < Date.now()) {
    await query(`UPDATE rental_bookings SET status = 'expired' WHERE id = $1`, [bookingId]);
    const err = new Error("The payment window has expired. Request a new booking.");
    err.status = 400;
    throw err;
  }
  const amount = Number(booking.amount);
  if (!Number.isFinite(amount) || amount < 1) {
    const err = new Error("This booking has no payable amount.");
    err.status = 400;
    throw err;
  }
  return booking;
}

async function attachPayuTxn(query, bookingId, txnid) {
  await query(`UPDATE rental_bookings SET payu_txnid = $2 WHERE id = $1`, [bookingId, String(txnid)]);
}

async function attachPayuTxnToGroup(query, checkoutGroupId, txnid) {
  await query(`UPDATE rental_bookings SET payu_txnid = $2 WHERE checkout_group_id = $1`, [
    String(checkoutGroupId),
    String(txnid)
  ]);
}

async function confirmBookingFromPayment(query, { bookingId, txnid }) {
  const updated = await query(
    `
    UPDATE rental_bookings
    SET status = 'confirmed',
        confirmed_at = NOW(),
        payment_due_at = NULL,
        reservation_expires_at = NULL,
        booking_code = COALESCE(NULLIF(booking_code, ''), $3),
        payu_txnid = COALESCE(NULLIF($2, ''), payu_txnid)
    WHERE id = $1
      AND status IN ('reserved', 'payment_pending', 'held', 'pending', 'approved')
    RETURNING ${bookingSelectColumns()}, user_id AS "userId"
    `,
    [bookingId, String(txnid || ""), generateBookingCode()]
  );
  return updated.rows[0] || null;
}

/**
 * Server-side payment confirmation for single bookings or multi-equipment checkout groups.
 * Handles delayed payments: if reservation expired, checks whether the slot is still free;
 * if taken by another booking, initiates a refund record instead of double-booking.
 */
async function confirmCheckoutFromPayment(pool, { bookingId, checkoutGroupId, txnid, mihpayid = "" }) {
  return withTransaction(pool, async (txQuery) => {
    let rows = [];
    if (checkoutGroupId) {
      const res = await txQuery(
        `SELECT ${bookingSelectColumns()}, user_id AS "userId" FROM rental_bookings WHERE checkout_group_id = $1 ORDER BY id ASC`,
        [String(checkoutGroupId)]
      );
      rows = res.rows;
    } else if (bookingId > 0) {
      const res = await txQuery(
        `SELECT ${bookingSelectColumns()}, user_id AS "userId" FROM rental_bookings WHERE id = $1 LIMIT 1`,
        [bookingId]
      );
      rows = res.rows;
    } else if (txnid) {
      const res = await txQuery(
        `SELECT ${bookingSelectColumns()}, user_id AS "userId" FROM rental_bookings WHERE payu_txnid = $1 ORDER BY id ASC`,
        [String(txnid)]
      );
      rows = res.rows;
    }

    const confirmed = [];
    const refundRequired = [];

    for (const row of rows) {
      const st = String(row.status || "").toLowerCase();
      if (st === "confirmed") {
        confirmed.push(row);
        continue;
      }

      if (["reserved", "payment_pending", "held", "pending", "approved"].includes(st)) {
        const updated = await confirmBookingFromPayment(txQuery, { bookingId: row.id, txnid });
        if (updated) confirmed.push(updated);
        continue;
      }

      // Delayed payment after expiry or payment_failed: re-check overlap under lock before confirming.
      if (st === "expired" || st === "payment_failed") {
        if (row.listingId) {
          await txQuery(`SELECT id FROM provider_listings WHERE id::text = $1 FOR UPDATE`, [String(row.listingId)]);
        }
        const active = await listActiveBookingsForDate(txQuery, row.listingId, row.date);
        const conflict = active.some(
          (b) => Number(b.id) !== Number(row.id) && rangesOverlap(row.startMinutes, row.endMinutes, b.startMinutes, b.endMinutes)
        );
        if (!conflict) {
          const updated = await txQuery(
            `
            UPDATE rental_bookings
            SET status = 'confirmed',
                confirmed_at = NOW(),
                payment_due_at = NULL,
                reservation_expires_at = NULL,
                booking_code = COALESCE(NULLIF(booking_code, ''), $3),
                payu_txnid = COALESCE(NULLIF($2, ''), payu_txnid)
            WHERE id = $1
            RETURNING ${bookingSelectColumns()}, user_id AS "userId"
            `,
            [row.id, String(txnid || ""), generateBookingCode()]
          );
          if (updated.rows[0]) confirmed.push(updated.rows[0]);
        } else {
          const marked = await txQuery(
            `
            UPDATE rental_bookings
            SET status = 'refund_required',
                payu_txnid = COALESCE(NULLIF($2, ''), payu_txnid)
            WHERE id = $1
            RETURNING ${bookingSelectColumns()}, user_id AS "userId"
            `,
            [row.id, String(txnid || "")]
          );
          await txQuery(
            `
            INSERT INTO rental_refund_requests (booking_id, checkout_group_id, user_id, payu_txnid, mihpayid, amount, reason, status)
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'initiated')
            `,
            [
              row.id,
              String(row.checkoutGroupId || ""),
              Number(row.userId) || 0,
              String(txnid || ""),
              String(mihpayid || ""),
              Number(row.amount) || 0,
              "Payment succeeded after reservation expired and slot was booked by another customer."
            ]
          );
          if (marked.rows[0]) refundRequired.push(marked.rows[0]);
        }
      }
    }

    return { confirmed, refundRequired };
  });
}

async function releaseFailedPayment(query, { bookingId, checkoutGroupId, txnid }) {
  if (checkoutGroupId) {
    await query(
      `UPDATE rental_bookings SET status = 'payment_failed', reservation_expires_at = NULL, payment_due_at = NULL WHERE checkout_group_id = $1 AND status = 'reserved'`,
      [String(checkoutGroupId)]
    );
    return;
  }
  if (bookingId > 0) {
    await query(
      `UPDATE rental_bookings SET status = 'payment_failed', reservation_expires_at = NULL, payment_due_at = NULL WHERE id = $1 AND status = 'reserved'`,
      [bookingId]
    );
    return;
  }
  if (txnid) {
    await query(
      `UPDATE rental_bookings SET status = 'payment_failed', reservation_expires_at = NULL, payment_due_at = NULL WHERE payu_txnid = $1 AND status = 'reserved'`,
      [String(txnid)]
    );
  }
}

async function cancelBooking(query, { bookingId, userId }) {
  await expireStaleBookings(query);
  const found = await query(
    `SELECT ${bookingSelectColumns()}, user_id AS "userId" FROM rental_bookings WHERE id = $1 AND user_id = $2 LIMIT 1`,
    [bookingId, userId]
  );
  const row = found.rows[0];
  if (!row) {
    const err = new Error("Booking not found");
    err.status = 404;
    throw err;
  }
  const st = String(row.status || "").toLowerCase();
  if (!["reserved", "held", "payment_pending", "confirmed", "pending", "approved"].includes(st)) {
    const err = new Error("This booking cannot be cancelled.");
    err.status = 400;
    throw err;
  }
  const updated = await query(
    `
    UPDATE rental_bookings
    SET status = 'cancelled',
        cancelled_at = NOW(),
        reservation_expires_at = NULL,
        payment_due_at = NULL
    WHERE id = $1
    RETURNING ${bookingSelectColumns()}, user_id AS "userId"
    `,
    [bookingId]
  );
  return updated.rows[0];
}

async function findBookingByPayuTxn(query, txnid) {
  const found = await query(
    `
    SELECT ${bookingSelectColumns()}, user_id AS "userId"
    FROM rental_bookings
    WHERE payu_txnid = $1
    LIMIT 1
    `,
    [String(txnid)]
  );
  return found.rows[0] || null;
}

module.exports = {
  SLOT_TIMES,
  HOLD_HOURS,
  PAYMENT_MINUTES,
  getReservationMinutes,
  ensureRentalBookingsSchema,
  expireStaleBookings,
  getListingAvailability,
  saveListingAvailability,
  getAvailableSlots,
  reserveCartCheckout,
  createHeldBooking,
  decideHeldBooking,
  getPayableBooking,
  attachPayuTxn,
  attachPayuTxnToGroup,
  confirmBookingFromPayment,
  confirmCheckoutFromPayment,
  releaseFailedPayment,
  cancelBooking,
  findBookingByPayuTxn,
  bookingSelectColumns,
  parseRate,
  parseTimeToMinutes,
  formatMinutesToLabel,
  formatMinutesTo24h,
  calculateRentalPrice
};
