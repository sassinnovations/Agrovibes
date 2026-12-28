const test = require("node:test");
const assert = require("node:assert/strict");
const {
  calculateRentalPrice,
  createHeldBooking,
  decideHeldBooking,
  getAvailableSlots,
  getPayableBooking,
  cancelBooking,
  parseTimeToMinutes
} = require("../src/rentalBookingEngine");

test("calculateRentalPrice handles hourly rates and flat daily/acre rates", () => {
  const threeHours = calculateRentalPrice(100, "Hour", 180);
  assert.equal(threeHours.pricingMode, "hourly");
  assert.equal(threeHours.durationHours, 3);
  assert.equal(threeHours.amount, 300);

  const halfHour = calculateRentalPrice(200, "Per Hour", 30);
  assert.equal(halfHour.pricingMode, "hourly");
  assert.equal(halfHour.durationHours, 0.5);
  assert.equal(halfHour.amount, 100);

  const dailyFlat = calculateRentalPrice(1200, "Day", 240);
  assert.equal(dailyFlat.pricingMode, "flat");
  assert.equal(dailyFlat.durationHours, 4);
  assert.equal(dailyFlat.amount, 1200);
});

test("parseTimeToMinutes parses 12h and 24h formats and rejects invalid input", () => {
  assert.equal(parseTimeToMinutes("9:00 AM"), 540);
  assert.equal(parseTimeToMinutes("12:00 PM"), 720);
  assert.equal(parseTimeToMinutes("18:30"), 1110);
  assert.equal(parseTimeToMinutes("25:00"), null);
  assert.equal(parseTimeToMinutes(""), null);
});

test("createHeldBooking preserves startTime and endTime range across multi-hour requests", async () => {
  const insertedCalls = [];
  const mockQuery = async (sql, params = []) => {
    const text = String(sql);
    if (text.includes("UPDATE rental_bookings")) {
      return { rows: [] };
    }
    if (text.includes("FROM provider_listings") && text.includes("rate_unit")) {
      return {
        rows: [
          {
            id: 42,
            providerUserId: 99,
            title: "John Deere Tractor",
            category: "Tractors",
            dailyRate: 150,
            rateUnit: "Hour",
            status: "approved"
          }
        ]
      };
    }
    if (text.includes("SELECT booking_mode")) {
      return { rows: [{ bookingMode: "request" }] };
    }
    if (text.includes("FROM provider_listing_availability")) {
      return { rows: [] };
    }
    if (text.includes("FROM provider_listing_blackouts")) {
      return { rows: [] };
    }
    if (text.includes("FROM rental_bookings") && text.includes("status = ANY")) {
      return { rows: [] };
    }
    if (text.includes("INSERT INTO rental_bookings")) {
      insertedCalls.push(params);
      return {
        rows: [
          {
            id: 501,
            bookingCode: params[1],
            listingId: params[2],
            title: params[3],
            category: params[4],
            location: params[5],
            date: params[6],
            time: params[7],
            startMinutes: params[8],
            endMinutes: params[9],
            durationHours: params[10],
            bookingMode: "request",
            status: "held",
            amount: params[12],
            providerUserId: params[14]
          }
        ]
      };
    }
    return { rows: [] };
  };

  const created = await createHeldBooking(mockQuery, {
    userId: 7,
    listingId: "42",
    location: "Madhapur, Hyderabad",
    bookingDate: "2027-01-15",
    bookingTime: "9:00 AM",
    startTime: "9:00 AM",
    endTime: "12:00 PM",
    note: "Paddy field"
  });

  assert.equal(insertedCalls.length, 1);
  assert.equal(created.booking.time, "9:00 AM - 12:00 PM");
  assert.equal(created.booking.startMinutes, 540);
  assert.equal(created.booking.endMinutes, 720);
  assert.equal(created.booking.durationHours, 3);
  assert.equal(created.booking.amount, 450);
  assert.equal(created.booking.status, "held");
});

test("getAvailableSlots blocks blackouts and active booking ranges", async () => {
  const mockQuery = async (sql) => {
    const text = String(sql);
    if (text.includes("SELECT booking_mode")) return { rows: [{ bookingMode: "instant" }] };
    if (text.includes("FROM provider_listing_availability")) return { rows: [] };
    if (text.includes("FROM provider_listing_blackouts")) {
      return {
        rows: [
          {
            id: 1,
            startDate: "2027-01-20",
            endDate: "2027-01-20",
            startMinutes: null,
            endMinutes: null,
            reason: "Tractor maintenance"
          }
        ]
      };
    }
    if (text.includes("FROM rental_bookings")) {
      return {
        rows: [{ id: 10, time: "9:00 AM - 11:00 AM", startMinutes: 540, endMinutes: 660, status: "confirmed" }]
      };
    }
    return { rows: [] };
  };

  const blackoutSlots = await getAvailableSlots(mockQuery, "42", "2027-01-20");
  assert.ok(blackoutSlots.length > 0);
  assert.ok(blackoutSlots.every((s) => s.available === false && s.reason === "Tractor maintenance"));

  const openSlots = await getAvailableSlots(mockQuery, "42", "2027-01-21");
  const slot9 = openSlots.find((s) => s.startMinutes === 540);
  const slot10 = openSlots.find((s) => s.startMinutes === 600);
  const slot11 = openSlots.find((s) => s.startMinutes === 660);
  assert.equal(slot9?.available, false);
  assert.equal(slot9?.reason, "Already booked");
  assert.equal(slot10?.available, false);
  assert.equal(slot11?.available, true);
  assert.equal(slot11?.reason, null);
});

test("decideHeldBooking, getPayableBooking, and cancelBooking enforce status transitions", async () => {
  let currentStatus = "held";
  const futureDue = new Date(Date.now() + 20 * 60 * 1000).toISOString();

  const mockQuery = async (sql) => {
    const text = String(sql);
    if (text.includes("FROM rental_bookings b")) {
      return {
        rows: [{ id: 12, customerId: 7, title: "Rotavator", status: currentStatus, amount: 300 }]
      };
    }
    if (text.includes("SET status = 'payment_pending'")) {
      currentStatus = "payment_pending";
      return { rows: [{ id: 12, title: "Rotavator", status: "payment_pending", paymentDueAt: futureDue, amount: 300 }] };
    }
    if (text.includes("WHERE id = $1 AND user_id = $2")) {
      return {
        rows: [{ id: 12, title: "Rotavator", status: currentStatus, paymentDueAt: futureDue, amount: 300 }]
      };
    }
    if (text.includes("SET status = 'cancelled'")) {
      currentStatus = "cancelled";
      return { rows: [{ id: 12, title: "Rotavator", status: "cancelled" }] };
    }
    return { rows: [] };
  };

  const approved = await decideHeldBooking(mockQuery, { bookingId: 12, providerUserId: 99, status: "approved" });
  assert.equal(approved.next, "payment_pending");

  const payable = await getPayableBooking(mockQuery, { bookingId: 12, userId: 7 });
  assert.equal(payable.status, "payment_pending");

  const cancelled = await cancelBooking(mockQuery, { bookingId: 12, userId: 7 });
  assert.equal(cancelled.status, "cancelled");
});
