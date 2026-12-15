/**
 * Shared rental booking engine (Book Now now; cart multi-item later).
 *
 * States:
 *   held            → slot held, waiting for provider
 *   rejected        → provider declined
 *   payment_pending → approved; customer has 30 minutes to pay
 *   confirmed       → PayU success verified
 *   expired         → hold or payment window lapsed
 *
 * Legacy pending/approved rows are still readable; Book Now creates held.
 */

const HOLD_HOURS = 24;
const PAYMENT_MINUTES = 30;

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

const ACTIVE_SLOT_STATUSES = ["held", "payment_pending", "confirmed", "pending", "approved"];

let bookingsSchemaReady = false;

function parseRate(value) {
  const n = Number(String(value ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function bookingSelectColumns() {
  return `
    id,
    listing_id AS "listingId",
    title,
    category,
    location,
    booking_date AS "date",
    booking_time AS "time",
    note,
    status,
    amount,
    hold_expires_at AS "holdExpiresAt",
    payment_due_at AS "paymentDueAt",
    payu_txnid AS "payuTxnId",
    provider_user_id AS "providerUserId",
    confirmed_at AS "confirmedAt",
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
  bookingsSchemaReady = true;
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
    WHERE status = 'payment_pending'
      AND payment_due_at IS NOT NULL
      AND payment_due_at < NOW()
    `
  );
}

async function listTakenSlots(query, listingId, bookingDate) {
  const result = await query(
    `
    SELECT booking_time AS time
    FROM rental_bookings
    WHERE listing_id = $1
      AND booking_date = $2
      AND status = ANY($3::text[])
      AND COALESCE(booking_time, '') <> ''
    `,
    [String(listingId), String(bookingDate), ACTIVE_SLOT_STATUSES]
  );
  return new Set(result.rows.map((row) => String(row.time || "").trim()).filter(Boolean));
}

async function getAvailableSlots(query, listingId, bookingDate) {
  await expireStaleBookings(query);
  const taken = await listTakenSlots(query, listingId, bookingDate);
  return SLOT_TIMES.map((time) => ({
    time,
    available: !taken.has(time)
  }));
}

async function createHeldBooking(query, {
  userId,
  listingId,
  location,
  bookingDate,
  bookingTime,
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
  const time = String(bookingTime || "").trim();
  if (!SLOT_TIMES.includes(time)) {
    const err = new Error("Choose a valid time slot.");
    err.status = 400;
    throw err;
  }
  const date = String(bookingDate || "").trim().slice(0, 40);
  if (date.length < 4) {
    const err = new Error("Choose a booking date.");
    err.status = 400;
    throw err;
  }
  const taken = await listTakenSlots(query, listingId, date);
  if (taken.has(time)) {
    const err = new Error("That time slot is no longer available.");
    err.status = 409;
    throw err;
  }
  const amount = parseRate(row.dailyRate);
  if (amount < 1) {
    const err = new Error("This listing needs a rate before it can be booked.");
    err.status = 400;
    throw err;
  }
  const holdExpiresAt = new Date(Date.now() + HOLD_HOURS * 60 * 60 * 1000);
  const inserted = await query(
    `
    INSERT INTO rental_bookings (
      user_id, listing_id, title, category, location, booking_date, booking_time,
      note, status, amount, hold_expires_at, provider_user_id
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'held', $9, $10, $11)
    RETURNING ${bookingSelectColumns()}
    `,
    [
      userId,
      String(listingId),
      String(row.title || "").slice(0, 180),
      String(row.category || "").slice(0, 80),
      String(location || "").trim().slice(0, 80),
      date,
      time,
      String(note || "").trim().slice(0, 500),
      amount,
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
  // Accept legacy pending as well as held.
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
  if (String(booking.status || "").toLowerCase() !== "payment_pending") {
    const err = new Error("This booking is not waiting for payment.");
    err.status = 400;
    throw err;
  }
  if (booking.paymentDueAt && new Date(booking.paymentDueAt).getTime() < Date.now()) {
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

async function confirmBookingFromPayment(query, { bookingId, txnid }) {
  const updated = await query(
    `
    UPDATE rental_bookings
    SET status = 'confirmed',
        confirmed_at = NOW(),
        payment_due_at = NULL,
        payu_txnid = COALESCE(NULLIF($2, ''), payu_txnid)
    WHERE id = $1
      AND status IN ('payment_pending', 'held', 'pending', 'approved')
    RETURNING ${bookingSelectColumns()}, user_id AS "userId"
    `,
    [bookingId, String(txnid || "")]
  );
  return updated.rows[0] || null;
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
  ensureRentalBookingsSchema,
  expireStaleBookings,
  getAvailableSlots,
  createHeldBooking,
  decideHeldBooking,
  getPayableBooking,
  attachPayuTxn,
  confirmBookingFromPayment,
  findBookingByPayuTxn,
  bookingSelectColumns,
  parseRate
};
