import { API_BASE_URL, fetchWithAuth } from "./client";

export type PublicRentalListing = {
  id: number;
  title: string;
  category: string;
  channel: string;
  status: string;
  createdAt: string;
  providerName: string;
  imageUrl?: string | null;
  dailyRate?: number | string | null;
  rateUnit?: string | null;
  bookingMode?: "instant" | "request" | string | null;
  locationLabel?: string | null;
  radiusKm?: number | string | null;
  distanceKm?: number | string | null;
  providerUserId?: number | null;
  verified?: boolean;
};

export type CustomerRentalBooking = {
  id: number;
  bookingCode?: string | null;
  checkoutGroupId?: string | null;
  listingId?: string | null;
  title: string;
  category: string;
  location: string;
  date: string;
  time?: string | null;
  startMinutes?: number | null;
  endMinutes?: number | null;
  durationHours?: number | string | null;
  bookingMode?: string | null;
  note: string;
  status: string;
  amount?: number | string | null;
  holdExpiresAt?: string | null;
  reservationExpiresAt?: string | null;
  paymentDueAt?: string | null;
  payuTxnId?: string | null;
  confirmedAt?: string | null;
  cancelledAt?: string | null;
  createdAt?: string | null;
};

export type RentalSlot = {
  time: string;
  startTime?: string;
  endTime?: string;
  startMinutes?: number;
  endMinutes?: number;
  available: boolean;
  reason?: string | null;
};

export async function fetchPublicRentals(token: string | null, near?: { lat?: number | null; lng?: number | null }) {
  const params = new URLSearchParams();
  if (Number.isFinite(Number(near?.lat)) && Number.isFinite(Number(near?.lng))) {
    params.set("lat", String(near?.lat));
    params.set("lng", String(near?.lng));
  }
  const query = params.toString();
  return (await fetchWithAuth(`${API_BASE_URL}/v1/rentals/listings${query ? `?${query}` : ""}`, token)) as {
    listings: PublicRentalListing[];
  };
}

export async function fetchRentalSlots(token: string, listingId: string | number, date: string) {
  const params = new URLSearchParams({ date });
  return (await fetchWithAuth(
    `${API_BASE_URL}/v1/rentals/listings/${encodeURIComponent(String(listingId))}/slots?${params}`,
    token
  )) as {
    date: string;
    slots: RentalSlot[];
    bookingMode?: "instant" | "request";
    dailyRate?: number | string | null;
    rateUnit?: string | null;
    reservationMinutes?: number;
  };
}

export async function fetchMyRentalBookings(token: string) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/rentals/bookings`, token)) as {
    bookings: CustomerRentalBooking[];
  };
}

/** Request Booking — holds the slot and notifies the provider. */
export async function bookPublicRental(
  token: string,
  payload: {
    listingId: string;
    date: string;
    time?: string;
    startTime?: string;
    endTime?: string;
    location?: string;
    note?: string;
    title?: string;
    category?: string;
  }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/rentals/bookings`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as { booking: CustomerRentalBooking };
}

export type CartReserveItem = {
  listingId: string;
  date: string;
  startTime?: string;
  endTime?: string;
  startMinutes?: number;
  endMinutes?: number;
};

/** Atomic multi-equipment checkout: revalidates & reserves all slots together, then starts PayU payment. */
export async function reserveCartCheckout(
  token: string,
  payload: {
    items: CartReserveItem[];
    location?: string;
    note?: string;
    method: string;
    returnUrl: string;
    email: string;
    firstname?: string;
    phone?: string;
  }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/rentals/checkout/reserve`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as {
    checkoutGroupId: string;
    bookings: CustomerRentalBooking[];
    totalAmount: number;
    reservationExpiresAt: string;
    reservationMinutes: number;
    payment: {
      txnid: string;
      mode: "test" | "live";
      startUrl: string;
      amount: string;
    } | null;
  };
}

export async function startBookingPayment(
  token: string,
  bookingId: number,
  payload: { method: string; returnUrl: string; email?: string; firstname?: string; phone?: string }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/rentals/bookings/${bookingId}/pay`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as {
    txnid: string;
    mode: "test" | "live";
    startUrl: string;
    bookingId: number;
    amount: string;
    paymentDueAt?: string | null;
  };
}

export async function cancelRentalBooking(token: string, bookingId: number) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/rentals/bookings/${bookingId}/cancel`, token, {
    method: "POST"
  })) as { booking: CustomerRentalBooking };
}

export function bookingStatusLabel(status: string) {
  switch (String(status || "").toLowerCase()) {
    case "reserved":
      return "Reserved · Pay now";
    case "held":
      return "Awaiting provider";
    case "payment_pending":
      return "Payment due";
    case "confirmed":
    case "approved":
      return "Confirmed";
    case "payment_failed":
      return "Payment failed";
    case "cancelled":
      return "Cancelled";
    case "refund_required":
      return "Refund initiated";
    case "rejected":
      return "Declined";
    case "expired":
      return "Expired";
    default:
      return status ? status.charAt(0).toUpperCase() + status.slice(1) : "Pending";
  }
}
