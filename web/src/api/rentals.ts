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
  locationLabel?: string | null;
  radiusKm?: number | string | null;
  distanceKm?: number | string | null;
  providerUserId?: number | null;
};

export type CustomerRentalBooking = {
  id: number;
  listingId?: string | null;
  title: string;
  category: string;
  location: string;
  date: string;
  time?: string | null;
  note: string;
  status: string;
  amount?: number | string | null;
  holdExpiresAt?: string | null;
  paymentDueAt?: string | null;
  payuTxnId?: string | null;
  confirmedAt?: string | null;
  createdAt?: string | null;
};

export type RentalSlot = {
  time: string;
  available: boolean;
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
  )) as { date: string; slots: RentalSlot[] };
}

export async function fetchMyRentalBookings(token: string) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/rentals/bookings`, token)) as {
    bookings: CustomerRentalBooking[];
  };
}

/** Book Now — holds the slot and notifies the provider. */
export async function bookPublicRental(
  token: string,
  payload: {
    listingId: string;
    date: string;
    time?: string;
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

export function bookingStatusLabel(status: string) {
  switch (String(status || "").toLowerCase()) {
    case "held":
      return "Awaiting provider";
    case "payment_pending":
      return "Payment due";
    case "confirmed":
    case "approved":
      return "Confirmed";
    case "rejected":
      return "Declined";
    case "expired":
      return "Expired";
    default:
      return status ? status.charAt(0).toUpperCase() + status.slice(1) : "Pending";
  }
}
